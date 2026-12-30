//! What an agent runs in a page ends with the value it wants to know, as in a console. Engines
//! without one take only the body of a function, which has to say what it returns.

/// Reports what came out as the DevTools protocol does.
const REPORT: &str = r#"
const sangiReport = (value) => {
  const type = typeof value;
  if (value === undefined) return { result: { type } };
  if (type === "function" || type === "symbol" || type === "bigint") return { result: { type, description: String(value) } };
  if (type === "number" && !Number.isFinite(value)) return { result: { type, unserializableValue: String(value) } };
  try { JSON.stringify(value); return { result: { type, value } }; }
  catch { return { result: { type, description: String(value) } }; }
};"#;

/// The code gets a function of its own, so that it can return and may give its variables any name.
fn wrap(before: &str, last: Option<&str>) -> String {
    let value = last.map_or_else(String::new, |last| format!("\n;return (\n{last}\n);"));
    format!(
        "{REPORT}\ntry {{\nreturn JSON.stringify(sangiReport(await (async () => {{\n{before}{value}\n}})()));\n}} catch (error) {{\nconst description = String(error && error.stack && error.name ? error.name + \": \" + error.message : error);\nreturn JSON.stringify({{ exceptionDetails: {{ text: \"Uncaught\", exception: {{ description }} }} }});\n}}"
    )
}

/// Bodies of functions that do what the code does and return its last value, the likeliest first.
/// Those that are not JavaScript fail before anything of them has run, so they can be tried in turn.
pub fn bodies(code: &str) -> Vec<String> {
    let code = code.trim();
    let bare = code.trim_end_matches([';', ' ', '\n', '\r', '\t']);
    let mut all = vec![wrap("", Some(bare))];
    for at in ends(bare).into_iter().rev().take(12) {
        let (before, last) = bare.split_at(at);
        all.push(wrap(before, Some(last)));
    }
    all.push(wrap(code, None));
    all
}

/// The word that code ends with, and what is before it.
fn last_word(code: &str) -> (&str, &str) {
    let code = code.trim_end();
    code.split_at(code.trim_end_matches(|c: char| c.is_alphanumeric() || "_$".contains(c)).len())
}

/// Whether a bracket that opens after this is the head of a statement whose body is still to come.
fn begins_head(code: &str) -> bool {
    let (rest, word) = last_word(code);
    match word {
        "if" | "for" | "while" | "with" => !rest.trim_end().ends_with('.'),
        "await" => last_word(rest).1 == "for",
        _ => false,
    }
}

/// Where a statement may end and another begin, outside of brackets, texts and comments.
fn ends(code: &str) -> Vec<usize> {
    let bytes = code.as_bytes();
    let mut found = Vec::new();
    let mut open: Vec<u8> = Vec::new();
    // The last character that means something, which tells a division from a pattern
    let mut before = b';';
    // Where it ends, and whether each round bracket belongs to an `if` or a loop
    let mut till = 0;
    let mut heads: Vec<bool> = Vec::new();
    let mut head = false;
    let mut at = 0;
    while at < bytes.len() {
        let c = bytes[at];
        let next = bytes.get(at + 1).copied().unwrap_or(0);
        match c {
            b'/' if next == b'/' => {
                at += code[at..].find('\n').unwrap_or(code.len() - at);
                continue;
            }
            b'/' if next == b'*' => {
                at += code[at..].find("*/").map_or(code.len() - at, |end| end + 2);
                continue;
            }
            b'"' | b'\'' => {
                at = past(bytes, at, c);
                before = c;
                continue;
            }
            b'/' if b"(,=:[!&|?{};+-*%~^<>".contains(&before) => {
                at = past(bytes, at, b'/');
                before = b'/';
                continue;
            }
            b'`' if open.last() == Some(&b'`') => {
                open.pop();
            }
            b'`' => open.push(b'`'),
            b'\\' if open.last() == Some(&b'`') => {
                at += 2;
                continue;
            }
            b'$' if next == b'{' && open.last() == Some(&b'`') => {
                open.push(b'{');
                at += 2;
                before = b'{';
                continue;
            }
            _ if open.last() == Some(&b'`') => {}
            b'(' | b'[' | b'{' => {
                open.push(c);
                if c == b'(' {
                    heads.push(begins_head(&code[..till]));
                }
            }
            b')' | b']' | b'}' => {
                open.pop();
                if c == b')' {
                    head = heads.pop().unwrap_or(false);
                }
            }
            b';' if open.is_empty() => found.push(at + 1),
            b'\n' if open.is_empty() => {
                let rest = code[at..].trim_start();
                let goes_on = rest.is_empty()
                    || rest.starts_with(|c| "+-*/%.,([`&|?:=<>;)]}".contains(c))
                    || b",=(+-*/%&|?:<!.".contains(&before)
                    || (before == b')' && head)
                    || (before.is_ascii_alphabetic() && ["else", "do"].contains(&last_word(&code[..till]).1));
                if !goes_on {
                    found.push(at + 1);
                }
            }
            _ => {}
        }
        if !c.is_ascii_whitespace() {
            before = c;
            till = at + 1;
        }
        at += 1;
    }
    found.retain(|&end| !code[end..].trim().is_empty());
    found
}

/// The place after a text or a pattern that begins here.
fn past(bytes: &[u8], from: usize, end: u8) -> usize {
    let mut at = from + 1;
    let mut in_class = false;
    while at < bytes.len() {
        match bytes[at] {
            b'\\' => at += 1,
            b'\n' => return at,
            b'[' if end == b'/' => in_class = true,
            b']' if end == b'/' => in_class = false,
            c if c == end && !in_class => return at + 1,
            _ => {}
        }
        at += 1;
    }
    bytes.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts(code: &str) -> Vec<&str> {
        let mut from = 0;
        let mut out: Vec<&str> = ends(code)
            .into_iter()
            .map(|end| {
                let part = &code[from..end];
                from = end;
                part.trim()
            })
            .collect();
        out.push(code[from..].trim());
        out
    }

    #[test]
    fn finds_where_statements_end() {
        assert_eq!(parts("let a = 1; a + 1"), ["let a = 1;", "a + 1"]);
        assert_eq!(parts("let a = 1\na + 1"), ["let a = 1", "a + 1"]);
        assert_eq!(
            parts("const f = (x) => { g(); return x; }\nf(2)"),
            ["const f = (x) => { g(); return x; }", "f(2)"]
        );
        assert_eq!(parts("for (let i = 0; i < 3; i++) s += i; s"), ["for (let i = 0; i < 3; i++) s += i;", "s"]);
    }

    #[test]
    fn keeps_a_body_with_its_condition() {
        for whole in [
            "if (false)\n  a()",
            "if (a(1)) // why\n\n  b()",
            "for (const x of list)\n  total += x",
            "for await (const x of list)\n  use(x)",
            "while (busy())\n  step()",
        ] {
            assert_eq!(parts(whole), [whole], "{whole}");
        }
        assert_eq!(parts("if (a) b(); else\n  c()"), ["if (a) b();", "else\n  c()"]);
        assert_eq!(parts("if (a)\n  b()\nc"), ["if (a)\n  b()", "c"]);
        assert_eq!(parts("let b = a.with(0, 1)\nb"), ["let b = a.with(0, 1)", "b"]);
        assert_eq!(parts("await (f())\nb"), ["await (f())", "b"]);
    }

    #[test]
    fn leaves_texts_patterns_and_comments_alone() {
        for whole in [
            "'a;b' + \"c;\\\"d\"",
            "`a;${ `x;${ {a: ';'}.a }` };b`",
            "s.replace(/[/;]/g, '') + /;/.source",
            "a // one; two",
            "a /* ; \n */ + b",
            "document\n  .querySelectorAll('a')\n  .length",
            "a +\nb",
            "x = {\n a: 1,\n b: 2\n}",
        ] {
            assert_eq!(parts(whole), [whole], "{whole}");
        }
    }

    #[test]
    fn tries_the_whole_first_and_without_a_value_last() {
        let all = bodies("let é = 1;\né + 1;");
        assert!(all[0].contains("return (\nlet é = 1;\né + 1\n)"));
        assert!(all[1].contains("let é = 1;") && all[1].contains("return (\né + 1\n)"));
        assert!(all.last().unwrap().contains("=> {\nlet é = 1;\né + 1;\n})"));
    }
}
