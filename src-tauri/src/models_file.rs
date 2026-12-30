//! Servers that the user adds are kept in omp's own models.yml, between two marked lines. The rest
//! of the file is the user's and is left as it is.

use std::fs;
use std::path::Path;

/// The engine takes a `providers:` with nothing in it for a mistake.
const EMPTY: &str = "providers: {}\n";

/// The markers have this name in files that are already out there.
fn markers(id: &str) -> (String, String) {
    (format!("# BEGIN SANGI-OMP {id}"), format!("# END SANGI-OMP {id}"))
}

/// JSON is YAML too, and quotes everything that YAML would read as something else.
fn quoted(text: &str) -> String {
    serde_json::Value::from(text).to_string()
}

pub fn read(path: &Path) -> Result<String, String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(EMPTY.to_string()),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

pub fn write(path: &Path, text: &str) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Could not save {}: {e}", path.display());
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder).map_err(failed)?;
    }
    fs::write(path, text).map_err(failed)
}

/// A name that is good for an entry of the file, or nothing.
pub fn id_of(name: &str) -> Option<String> {
    let id: String = name
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '-' })
        .collect();
    let id = id.trim_matches(['-', '.']);
    (!id.is_empty()).then(|| id.to_string())
}

/// The address requests go to. Servers have their API under /v1 unless told otherwise.
pub fn address_of(typed: &str) -> Option<String> {
    let typed = typed.trim().trim_end_matches('/');
    let url = match typed.split_once("://") {
        Some(("http" | "https", _)) => typed.to_string(),
        Some(_) => return None,
        None => format!("http://{typed}"),
    };
    let (_, rest) = url.split_once("://")?;
    if rest.is_empty() || rest.contains(|c: char| c.is_whitespace() || c.is_control()) {
        return None;
    }
    Some(if rest.contains('/') { url } else { format!("{url}/v1") })
}

/// Takes the entry of a server out again. Files without one come back as they are.
pub fn without(text: &str, id: &str) -> String {
    let (begin, end) = markers(id);
    let mut inside = false;
    let mut kept = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let mark = line.trim();
        if mark == begin {
            inside = true;
        }
        if !inside {
            kept.push_str(line);
        }
        if mark == end {
            inside = false;
        }
    }
    // An end that is missing would take everything after it along
    if inside || kept == text {
        return text.to_string();
    }
    let mut lines: Vec<&str> = kept.lines().collect();
    if let Some(at) = lines.iter().position(|line| line.trim_end() == "providers:") {
        let next = lines[at + 1..].iter().find(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'));
        if !next.is_some_and(|line| line.starts_with([' ', '-'])) {
            lines[at] = EMPTY.trim_end();
            return lines.join("\n") + "\n";
        }
    }
    kept
}

/// The servers that were added here.
pub fn ids(text: &str) -> Vec<String> {
    let begin = markers("").0;
    text.lines().filter_map(|line| line.trim().strip_prefix(&begin)).map(str::to_string).collect()
}

pub fn has(text: &str, id: &str) -> bool {
    without(text, id) != text
}

/// Adds a server that lists its own models, in place of an earlier one with that name.
pub fn with(text: &str, id: &str, address: &str, has_key: bool) -> Result<String, String> {
    let text = without(text, id);
    let mut lines: Vec<&str> = text.lines().collect();
    let found = lines.iter().position(|line| line.starts_with("providers:"));
    let at = match found {
        Some(at) => {
            let value = lines[at]["providers:".len()..].split('#').next().unwrap_or_default().trim();
            if !["", "{}", "null", "~"].contains(&value) {
                return Err("Your models.yml is written in a way that Sangi cannot add to. Add the server there by hand.".to_string());
            }
            lines[at] = "providers:";
            at
        }
        None => {
            lines.push("providers:");
            lines.len() - 1
        }
    };
    // As far in as the entries that are there, or YAML takes it for something else
    let first = lines[at + 1..]
        .iter()
        .find(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'));
    let depth = first.map_or(0, |line| line.len() - line.trim_start_matches(' ').len());
    let pad = " ".repeat(if depth == 0 { 2 } else { depth });
    if lines[at + 1..].iter().any(|line| line.trim_end() == format!("{pad}{id}:")) {
        return Err(format!("Your models.yml has a provider named {id} already. Choose another name."));
    }

    let (begin, end) = markers(id);
    let mut entry = vec![
        begin,
        format!("{id}:"),
        format!("  baseUrl: {}", quoted(address)),
        "  api: openai-completions".to_string(),
    ];
    if !has_key {
        entry.push("  auth: none".to_string());
    }
    entry.push("  discovery:".to_string());
    entry.push("    type: openai-models-list".to_string());
    if !address.ends_with("/v1") {
        entry.push("    injectV1: false".to_string());
    }
    entry.push(end);
    let entry: Vec<String> = entry.iter().map(|line| format!("{pad}{line}")).collect();
    lines.splice(at + 1..at + 1, entry.iter().map(String::as_str));
    Ok(lines.join("\n") + "\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_replaces_and_removes_a_server() {
        let once = with("providers:\n", "mlx", "http://127.0.0.1:8081/v1", false).unwrap();
        assert_eq!(
            once,
            "providers:\n  # BEGIN SANGI-OMP mlx\n  mlx:\n    baseUrl: \"http://127.0.0.1:8081/v1\"\n    api: openai-completions\n    auth: none\n    discovery:\n      type: openai-models-list\n  # END SANGI-OMP mlx\n"
        );
        let again = with(&once, "mlx", "https://host/api/v3", true).unwrap();
        assert_eq!(again.matches("mlx:").count(), 1);
        assert!(again.contains("https://host/api/v3") && again.contains("injectV1: false"));
        assert!(!again.contains("auth: none"));
        assert_eq!(without(&again, "mlx"), "providers: {}\n");
        assert_eq!(without("providers:\n", "mlx"), "providers:\n");
        assert_eq!(ids(&again), ["mlx"]);
        assert!(has(&again, "mlx") && !has(&again, "ml"));
    }

    #[test]
    fn leaves_what_the_user_wrote_in_place() {
        let own = "# mine\nproviders: # all\n    acme:\n        baseUrl: x\n\nequivalence:\n  a: b\n";
        let with_new = with(own, "mlx", "http://h/v1", false).unwrap();
        assert!(with_new.starts_with("# mine\nproviders:\n    # BEGIN SANGI-OMP mlx\n    mlx:\n      baseUrl"));
        assert!(with_new.ends_with("    acme:\n        baseUrl: x\n\nequivalence:\n  a: b\n"));
        assert!(with(own, "acme", "http://h/v1", false).is_err());
        assert!(with("providers: {a: {b: c}}\n", "mlx", "http://h/v1", false).is_err());
        assert!(with("providers: {}\n", "mlx", "http://h/v1", false).unwrap().starts_with("providers:\n  #"));
        assert!(with("models: 1\n", "mlx", "http://h/v1", false).unwrap().starts_with("models: 1\nproviders:\n"));
        let cut = "providers:\n  # BEGIN SANGI-OMP mlx\n  mlx:\n";
        assert_eq!(without(cut, "mlx"), cut);
    }

    #[test]
    fn reads_what_the_user_types() {
        assert_eq!(id_of(" My Server! ").as_deref(), Some("my-server"));
        assert_eq!(id_of(" -- "), None);
        assert_eq!(address_of("localhost:8000").as_deref(), Some("http://localhost:8000/v1"));
        assert_eq!(address_of("https://h.io/v1/").as_deref(), Some("https://h.io/v1"));
        assert_eq!(address_of("https://h.io/api/v3").as_deref(), Some("https://h.io/api/v3"));
        assert_eq!(address_of("ftp://h"), None);
        assert_eq!(address_of("a b"), None);
        assert_eq!(address_of(""), None);
    }
}
