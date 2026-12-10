import React, { useState } from "react";
import { Check, ShieldAlert, X } from "lucide-react";
import type { ExtensionUiRequest } from "../types/omp";

interface ExtensionUiCardProps {
  request: ExtensionUiRequest;
  onRespond: (id: string, payload: Record<string, unknown>) => Promise<void>;
}

export function ExtensionUiCard({ request, onRespond }: ExtensionUiCardProps) {
  const [textVal, setTextVal] = useState(request.defaultValue ?? "");
  const [selectedVal, setSelectedVal] = useState<string>(() => {
    const first = request.options?.[0];
    if (!first) return "";
    return typeof first === "string" ? first : first.value;
  });
  const [submitting, setSubmitting] = useState(false);

  const submit = async (payload: Record<string, unknown>) => {
    setSubmitting(true);
    try {
      await onRespond(request.id, payload);
    } finally {
      setSubmitting(false);
    }
  };

  // Handle omp `ask` HTML form requests cleanly with native DOM form data extraction
  const handleHtmlFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data: Record<string, unknown> = {};
    for (const [k, v] of formData.entries()) {
      if (k in data) {
        const existing = data[k];
        data[k] = Array.isArray(existing) ? [...existing, v] : [existing, v];
      } else {
        data[k] = v;
      }
    }
    void submit({ data, value: JSON.stringify(data) });
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-sm">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[var(--status-amber)]" />
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            {request.title || `Action required (${request.method})`}
          </span>
        </div>
        <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
          rpc-ui · {request.method}
        </span>
      </div>

      <div className="space-y-3 p-4">
        {request.message && (
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-secondary)]">
            {request.message}
          </p>
        )}

        {request.html && (
          <form onSubmit={handleHtmlFormSubmit} className="space-y-3">
            <div
              className="sangi-prose rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-[13px] [&_fieldset]:my-2 [&_fieldset]:rounded-md [&_fieldset]:border [&_fieldset]:border-[var(--border-subtle)] [&_fieldset]:p-2.5 [&_input[type=text]]:w-full [&_input[type=text]]:rounded [&_input[type=text]]:border [&_input[type=text]]:border-[var(--border-default)] [&_input[type=text]]:bg-[var(--bg-input)] [&_input[type=text]]:px-2.5 [&_input[type=text]]:py-1.5 [&_label]:flex [&_label]:items-center [&_label]:gap-2 [&_label]:py-1 [&_legend]:px-1 [&_legend]:text-xs [&_legend]:font-medium [&_select]:rounded [&_select]:border [&_select]:border-[var(--border-default)] [&_select]:bg-[var(--bg-input)] [&_select]:px-2 [&_select]:py-1 [&_textarea]:w-full [&_textarea]:rounded [&_textarea]:border [&_textarea]:border-[var(--border-default)] [&_textarea]:bg-[var(--bg-input)] [&_textarea]:p-2"
              dangerouslySetInnerHTML={{ __html: request.html }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit({ cancelled: true })}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
              >
                <Check className="h-3.5 w-3.5" />
                Submit
              </button>
            </div>
          </form>
        )}

        {!request.html && request.method === "confirm" && (
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit({ confirmed: false })}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
              {request.cancelLabel || "Deny"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit({ confirmed: true })}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
            >
              <Check className="h-3.5 w-3.5" />
              {request.confirmLabel || "Approve"}
            </button>
          </div>
        )}

        {!request.html && request.method === "select" && request.options && (
          <div className="space-y-2">
            <div className="space-y-1.5">
              {request.options.map((opt, idx) => {
                const value = typeof opt === "string" ? opt : opt.value;
                const label = typeof opt === "string" ? opt : opt.label;
                const desc = typeof opt === "string" ? undefined : opt.description;
                const active = selectedVal === value;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedVal(value)}
                    className={`flex w-full flex-col rounded-lg border px-3 py-2 text-left transition ${
                      active
                        ? "border-[var(--accent-bg)] bg-[var(--bg-surface-hover)]"
                        : "border-[var(--border-subtle)] hover:border-[var(--border-default)]"
                    }`}
                  >
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">
                      {label}
                    </span>
                    {desc && (
                      <span className="text-[11.5px] text-[var(--text-muted)]">{desc}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit({ cancelled: true })}
                className="rounded-md border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit({ value: selectedVal })}
                className="rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Confirm
              </button>
            </div>
          </div>
        )}

        {!request.html &&
          request.method !== "confirm" &&
          request.method !== "select" && (
            <div className="space-y-2.5">
              <textarea
                rows={request.method === "editor" ? 5 : 2}
                value={textVal}
                onChange={(e) => setTextVal(e.target.value)}
                placeholder={request.placeholder || "Type your response…"}
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 font-mono text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submit({ cancelled: true })}
                  className="rounded-md border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submit({ value: textVal })}
                  className="rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  Send response
                </button>
              </div>
            </div>
          )}
      </div>
    </div>
  );
}
