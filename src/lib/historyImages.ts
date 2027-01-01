import type { ChatEntry, ToolCallItem } from "../types/omp";

// Only omit screenshots we have actually read back from this engine's history.
// Drafts, user attachments and live tool output must survive a detached window.
const persisted = new WeakSet<ToolCallItem>();
export function rememberImages(entries: ChatEntry[]) {
  for (const entry of entries) {
    if (entry.kind !== "assistant") continue;
    for (const tool of entry.toolCalls) if (tool.images?.length) persisted.add(tool);
  }
  return entries;
}

export function checkpointEntries(entries: ChatEntry[]) {
  let budget = 2 * 1024 * 1024;
  return entries.map(entry => {
    if (entry.kind !== "assistant") return entry;
    let changed = false;
    const toolCalls = entry.toolCalls.map(tool => {
      if (!persisted.has(tool) || !tool.images) return tool;
      for (const image of tool.images) budget -= image.dataUrl.length;
      if (budget >= 0) return tool;
      changed = true;
      return { ...tool, images: undefined, reloadImages: true };
    });
    return changed ? { ...entry, toolCalls } : entry;
  });
}

export const needsImages = (entries: ChatEntry[]) =>
  entries.some(e => e.kind === "assistant" && e.toolCalls.some(t => t.reloadImages));

// A live session can advance during restore. Patch just the missing images,
// preserving local notices, streaming entries, permissions and pending work.
export function restoreImages(entries: ChatEntry[], history: ChatEntry[]): ChatEntry[] {
  const images = new Map<string, ToolCallItem["images"]>();
  for (const entry of history) {
    if (entry.kind !== "assistant") continue;
    for (const tool of entry.toolCalls) if (tool.images?.length) images.set(tool.id, tool.images);
  }
  return entries.map(entry => {
    if (entry.kind !== "assistant" || !entry.toolCalls.some(t => t.reloadImages)) return entry;
    return { ...entry, toolCalls: entry.toolCalls.map(tool => {
      const data = images.get(tool.id);
      if (!tool.reloadImages || !data) return tool;
      const copy = { ...tool, images: data };
      delete copy.reloadImages;
      persisted.add(copy);
      return copy;
    }) };
  });
}
