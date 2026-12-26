//! Puts large omp messages back together. omp splits those over 1 MiB into `rpc_chunk` lines.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;

/// omp's own limit for one message.
const MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Default)]
pub struct FrameJoiner {
    id: String,
    count: u64,
    next: u64,
    bytes: Vec<u8>,
}

impl FrameJoiner {
    /// Takes one line from omp. Returns a whole message, or None while more parts are to come.
    pub fn push(&mut self, value: Value) -> Result<Option<Value>, String> {
        if value["type"] != "rpc_chunk" {
            return Ok(Some(value));
        }
        let joined = self.join(&value);
        if !matches!(joined, Ok(None)) {
            *self = Self::default();
        }
        joined
    }

    fn join(&mut self, part: &Value) -> Result<Option<Value>, String> {
        let id = part["chunkId"].as_str().unwrap_or_default();
        let (index, count) = (part["index"].as_u64(), part["count"].as_u64().unwrap_or(0));
        let total = part["byteLength"].as_u64().unwrap_or(0) as usize;
        if index == Some(0) {
            *self = Self { id: id.to_string(), count, ..Self::default() };
        }
        if id.is_empty() || id != self.id || index != Some(self.next) || count != self.count {
            return Err("A message from the engine arrived incomplete".to_string());
        }
        let data = STANDARD
            .decode(part["data"].as_str().unwrap_or_default())
            .map_err(|e| format!("Unreadable message from the engine: {e}"))?;
        if total > MAX_BYTES || self.bytes.len() + data.len() > total {
            return Err("A message from the engine was too large".to_string());
        }
        self.bytes.extend(data);
        self.next += 1;
        if self.next < self.count {
            return Ok(None);
        }
        if self.bytes.len() != total {
            return Err("A message from the engine arrived incomplete".to_string());
        }
        serde_json::from_slice(&self.bytes)
            .map(Some)
            .map_err(|e| format!("Unreadable message from the engine: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parts(message: &Value, id: &str, size: usize) -> Vec<Value> {
        let bytes = message.to_string().into_bytes();
        let chunks: Vec<&[u8]> = bytes.chunks(size).collect();
        chunks
            .iter()
            .enumerate()
            .map(|(index, data)| {
                json!({"type": "rpc_chunk", "chunkId": id, "index": index, "count": chunks.len(),
                       "byteLength": bytes.len(), "data": STANDARD.encode(data)})
            })
            .collect()
    }

    #[test]
    fn joins_a_message_over_the_line_limit() {
        // An odd part size cuts characters in half
        let message = json!({"type": "response", "data": "héllo 👋 ".repeat(200_000)});
        let mut joiner = FrameJoiner::default();
        let mut whole = None;
        for part in parts(&message, "rpc-1", 700_001) {
            assert!(whole.is_none());
            whole = joiner.push(part).unwrap();
        }
        assert_eq!(whole, Some(message));
        let small = json!({"type": "ready"});
        assert_eq!(joiner.push(small.clone()), Ok(Some(small)));
    }

    #[test]
    fn recovers_after_a_broken_message() {
        let message = json!({"type": "event", "text": "abcdefghij"});
        let mut joiner = FrameJoiner::default();
        let mut broken = parts(&message, "rpc-1", 10);
        joiner.push(broken.remove(0)).unwrap();
        assert!(joiner.push(broken.remove(1)).is_err());
        let mut whole = None;
        for part in parts(&message, "rpc-2", 10) {
            whole = joiner.push(part).unwrap();
        }
        assert_eq!(whole, Some(message));
    }
}
