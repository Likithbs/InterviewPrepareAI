"""
Lightweight test harness that wraps LeetCode-style stubs (Python / JavaScript)
so candidates can run `class Solution` / function stubs directly against
LeetCode example inputs (e.g. `nums = [2,7,11,15], target = 9`) on Judge0.
"""
import ast
import json
import re


def _split_top_level_assignments(raw_input: str) -> list[tuple[str, str]]:
    """
    Split `nums = [2,7,11,15], target = 9` or multiline `nums = [2,7]\ntarget = 9`
    into [(name, value_str), ...] without splitting inside brackets or quotes.
    """
    text = (raw_input or "").strip()
    if not text:
        return []

    # Find all `identifier =` positions at bracket depth 0 and outside quotes
    depth = 0
    in_quote: str | None = None
    escape = False
    starts: list[tuple[int, int, str]] = []

    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if escape:
            escape = False
            i += 1
            continue
        if ch == "\\" and in_quote:
            escape = True
            i += 1
            continue
        if in_quote:
            if ch == in_quote:
                in_quote = None
            i += 1
            continue
        if ch in ('"', "'"):
            in_quote = ch
            i += 1
            continue
        if ch in "([{":
            depth += 1
            i += 1
            continue
        if ch in ")]}":
            depth = max(0, depth - 1)
            i += 1
            continue

        if depth == 0:
            m = re.match(r"([A-Za-z_][A-Za-z0-9_]*)\s*=\s*", text[i:])
            if m and (i == 0 or text[i - 1] in (",", "\n", "\r", " ", "\t")):
                starts.append((i, i + m.end(), m.group(1)))
                i += m.end()
                continue
        i += 1

    if not starts:
        return []

    pairs: list[tuple[str, str]] = []
    for idx, (_, val_start, name) in enumerate(starts):
        val_end = starts[idx + 1][0] if idx + 1 < len(starts) else n
        val_str = text[val_start:val_end].strip().rstrip(",").strip()
        pairs.append((name, val_str))
    return pairs


def _normalize_expected_for_json(expected: str) -> str:
    """Normalize expected output (e.g. `[0, 1]` -> `[0,1]`, `true` -> `true`) when JSON/Python-literal."""
    cleaned = (expected or "").strip()
    if not cleaned:
        return ""
    for parser in (json.loads, ast.literal_eval):
        try:
            val = parser(cleaned)
            return json.dumps(val, separators=(",", ":"))
        except Exception:
            pass
    return cleaned


def _should_wrap_python(source_code: str, stdin: str) -> bool:
    if "class Solution" not in source_code:
        return False
    if 'if __name__' in source_code or "input(" in source_code or "sys.stdin" in source_code:
        return False
    return bool(_split_top_level_assignments(stdin))


def _should_wrap_js(source_code: str, stdin: str) -> bool:
    if "console.log(" in source_code or "fs.readFileSync" in source_code:
        return False
    has_fn = bool(re.search(r"(?:var|let|const)\s+([A-Za-z_]\w*)\s*=\s*function|function\s+([A-Za-z_]\w*)\s*\(", source_code))
    return has_fn and bool(_split_top_level_assignments(stdin))


def _parse_input_value(raw_val: str):
    """Parse a LeetCode input value string into a Python object."""
    cleaned = (raw_val or "").strip()
    for parser in (json.loads, ast.literal_eval):
        try:
            return parser(cleaned)
        except Exception:
            pass
    return cleaned


def _split_params(params_str: str) -> list[tuple[str, str]]:
    """Split C++/Java parameter list `vector<int>& nums, int target` into [(type, name), ...]."""
    text = (params_str or "").strip()
    if not text:
        return []
    parts = []
    depth = 0
    start = 0
    for idx, ch in enumerate(text):
        if ch in "<([":
            depth += 1
        elif ch in ">)]":
            depth = max(0, depth - 1)
        elif ch == "," and depth == 0:
            parts.append(text[start:idx].strip())
            start = idx + 1
    parts.append(text[start:].strip())

    parsed: list[tuple[str, str]] = []
    for part in parts:
        m = re.match(r"^(.+?)\s+([A-Za-z_]\w*)$", part)
        if m:
            parsed.append((m.group(1).strip(), m.group(2).strip()))
    return parsed


def _to_cpp_literal(val, cpp_type: str) -> str:
    t = re.sub(r"\bconst\b|&", "", cpp_type).strip()
    if isinstance(val, bool) or t == "bool":
        return "true" if bool(val) else "false"
    if t in ("char",):
        s = str(val)
        ch = s[0] if s else "\0"
        return "'" + ch.replace("\\", "\\\\").replace("'", "\\'") + "'"
    if t in ("string", "std::string"):
        return json.dumps(str(val))
    if t.startswith("vector<") or t.startswith("std::vector<"):
        inner = t[t.find("<") + 1 : t.rfind(">")].strip()
        if isinstance(val, list):
            return "{" + ", ".join(_to_cpp_literal(item, inner) for item in val) + "}"
    if isinstance(val, str):
        return json.dumps(val)
    if isinstance(val, list):
        return "{" + ", ".join(_to_cpp_literal(item, "auto") for item in val) + "}"
    return str(val)


def _should_wrap_cpp(source_code: str, stdin: str) -> bool:
    if "class Solution" not in source_code:
        return False
    if re.search(r"\bint\s+main\s*\(", source_code):
        return False
    return bool(_split_top_level_assignments(stdin))


def _wrap_cpp(source_code: str, stdin: str) -> str | None:
    sig_match = re.search(
        r"public:\s*([A-Za-z_][\w:<>,\s*&]*?)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{",
        source_code,
    )
    if not sig_match:
        return None

    ret_type = sig_match.group(1).strip()
    method_name = sig_match.group(2).strip()
    params = _split_params(sig_match.group(3))
    assignments = _split_top_level_assignments(stdin)
    if not params or len(assignments) < len(params):
        return None

    arg_decls = []
    arg_names = []
    for idx, (ptype, _pname) in enumerate(params):
        clean_type = re.sub(r"\bconst\b|&", "", ptype).strip()
        raw_val = assignments[idx][1]
        py_val = _parse_input_value(raw_val)
        cpp_lit = _to_cpp_literal(py_val, clean_type)
        var_name = f"_arg{idx}"
        arg_decls.append(f"    {clean_type} {var_name} = {cpp_lit};")
        arg_names.append(var_name)

    call_args = ", ".join(arg_names)
    if ret_type == "void":
        call_block = f"    sol.{method_name}({call_args});\n    _print_json({arg_names[0]});"
    else:
        call_block = f"    auto _res = sol.{method_name}({call_args});\n    _print_json(_res);"

    preamble = ""
    if "#include" not in source_code:
        preamble = "#include <bits/stdc++.h>\nusing namespace std;\n\n"
    elif "using namespace std;" not in source_code:
        preamble = "using namespace std;\n\n"

    helper_and_main = (
        "\n\n// --- Auto-generated LeetCode C++ test runner ---\n"
        "inline void _print_json(int v) { cout << v; }\n"
        "inline void _print_json(long long v) { cout << v; }\n"
        "inline void _print_json(double v) { cout << v; }\n"
        "inline void _print_json(bool v) { cout << (v ? \"true\" : \"false\"); }\n"
        "inline void _print_json(char v) { cout << '\"' << v << '\"'; }\n"
        "inline void _print_json(const string& s) {\n"
        "    cout << '\"';\n"
        "    for (char c : s) { if (c == '\"' || c == '\\\\') cout << '\\\\'; cout << c; }\n"
        "    cout << '\"';\n"
        "}\n"
        "template <typename T>\n"
        "void _print_json(const vector<T>& v) {\n"
        "    cout << '[';\n"
        "    for (size_t i = 0; i < v.size(); ++i) {\n"
        "        if (i) cout << ',';\n"
        "        _print_json(v[i]);\n"
        "    }\n"
        "    cout << ']';\n"
        "}\n"
        "int main() {\n"
        "    Solution sol;\n"
        + "\n".join(arg_decls)
        + "\n"
        + call_block
        + "\n    cout << endl;\n"
        "    return 0;\n"
        "}\n"
    )
    return preamble + source_code + helper_and_main


def _to_java_literal(val, java_type: str) -> str:
    t = java_type.strip()
    if t == "boolean" or isinstance(val, bool):
        return "true" if bool(val) else "false"
    if t == "long":
        return f"{int(val)}L"
    if t in ("double", "float"):
        return f"{val}{'f' if t == 'float' else ''}"
    if t == "char":
        s = str(val)
        ch = s[0] if s else " "
        return "'" + ch.replace("\\", "\\\\").replace("'", "\\'") + "'"
    if t == "String":
        return json.dumps(str(val))
    if t.endswith("[]") and isinstance(val, list):
        elem = t[:-2].strip()
        items = ", ".join(_to_java_literal(item, elem) for item in val)
        return f"new {t}{{{items}}}"
    if t.startswith("List<") and isinstance(val, list):
        inner = t[5:-1].strip()
        boxed = {"Integer": "int", "Long": "long", "Double": "double", "Boolean": "boolean", "Character": "char"}.get(inner, inner)
        items = ", ".join(_to_java_literal(item, boxed) for item in val)
        return f"new ArrayList<>(Arrays.asList({items}))"
    if isinstance(val, str):
        return json.dumps(val)
    return str(val)


def _should_wrap_java(source_code: str, stdin: str) -> bool:
    if "class Solution" not in source_code:
        return False
    if "public static void main" in source_code:
        return False
    return bool(_split_top_level_assignments(stdin))


def _wrap_java(source_code: str, stdin: str) -> str | None:
    sig_match = re.search(
        r"class\s+Solution\b[\s\S]*?public\s+([A-Za-z_][\w<>\[\],\s]*?)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{",
        source_code,
    )
    if not sig_match:
        return None

    ret_type = sig_match.group(1).strip()
    method_name = sig_match.group(2).strip()
    params = _split_params(sig_match.group(3))
    assignments = _split_top_level_assignments(stdin)
    if not params or len(assignments) < len(params):
        return None

    arg_decls = []
    arg_names = []
    for idx, (ptype, _pname) in enumerate(params):
        raw_val = assignments[idx][1]
        py_val = _parse_input_value(raw_val)
        java_lit = _to_java_literal(py_val, ptype)
        var_name = f"_arg{idx}"
        arg_decls.append(f"        {ptype} {var_name} = {java_lit};")
        arg_names.append(var_name)

    call_args = ", ".join(arg_names)
    if ret_type == "void":
        call_block = f"        sol.{method_name}({call_args});\n        System.out.println(_toJson({arg_names[0]}));"
    else:
        call_block = f"        Object _res = sol.{method_name}({call_args});\n        System.out.println(_toJson(_res));"

    preamble = "import java.util.*;\n\n" if "import java.util." not in source_code else ""
    # Judge0 compiles Main.java; ensure Solution isn't marked `public class Solution`
    cleaned_source = re.sub(r"\bpublic\s+class\s+Solution\b", "class Solution", source_code)

    runner = (
        "\n\n// --- Auto-generated LeetCode Java test runner ---\n"
        "public class Main {\n"
        "    private static String _toJson(Object v) {\n"
        "        if (v == null) return \"null\";\n"
        "        if (v instanceof Boolean || v instanceof Number) return String.valueOf(v);\n"
        "        if (v instanceof Character) return \"\\\"\" + v + \"\\\"\";\n"
        "        if (v instanceof String) {\n"
        "            String s = (String) v;\n"
        "            return \"\\\"\" + s.replace(\"\\\\\", \"\\\\\\\\\").replace(\"\\\"\", \"\\\\\\\"\") + \"\\\"\";\n"
        "        }\n"
        "        if (v instanceof int[]) {\n"
        "            int[] a = (int[]) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(a[i]); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        if (v instanceof long[]) {\n"
        "            long[] a = (long[]) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(a[i]); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        if (v instanceof double[]) {\n"
        "            double[] a = (double[]) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(a[i]); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        if (v instanceof boolean[]) {\n"
        "            boolean[] a = (boolean[]) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(a[i]); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        if (v instanceof char[]) {\n"
        "            char[] a = (char[]) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(_toJson(a[i])); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        if (v instanceof Object[]) {\n"
        "            Object[] a = (Object[]) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(_toJson(a[i])); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        if (v instanceof List<?>) {\n"
        "            List<?> list = (List<?>) v;\n"
        "            StringBuilder sb = new StringBuilder(\"[\");\n"
        "            for (int i = 0; i < list.size(); i++) { if (i > 0) sb.append(','); sb.append(_toJson(list.get(i))); }\n"
        "            return sb.append(']').toString();\n"
        "        }\n"
        "        return String.valueOf(v);\n"
        "    }\n"
        "    public static void main(String[] args) {\n"
        "        Solution sol = new Solution();\n"
        + "\n".join(arg_decls)
        + "\n"
        + call_block
        + "\n    }\n"
        "}\n"
    )
    return preamble + cleaned_source + runner


def prepare_submission(
    source_code: str,
    language_id: int,
    stdin: str = "",
    expected_output: str = "",
) -> tuple[str, str, str]:
    """
    If `source_code` is a LeetCode stub and `stdin` contains LeetCode-style
    assignments (e.g. `nums = [2,7,11,15], target = 9`), wrap `source_code`
    with a runner that invokes the stub and prints JSON output.

    Returns (wrapped_source_code, effective_stdin, normalized_expected_output).
    """
    if language_id in (70, 71) and _should_wrap_python(source_code, stdin):
        assignments = _split_top_level_assignments(stdin)
        kwargs_lines = []
        for name, val in assignments:
            # Convert JSON booleans/null if present
            py_val = re.sub(r"\btrue\b", "True", val)
            py_val = re.sub(r"\bfalse\b", "False", py_val)
            py_val = re.sub(r"\bnull\b", "None", py_val)
            kwargs_lines.append(f"    {name!r}: {py_val},")

        preamble = (
            "from typing import *\n"
            "import ast, collections, functools, heapq, itertools, json, math, re\n\n"
        )
        runner = (
            "\n\n# --- Auto-generated LeetCode test runner ---\n"
            "if __name__ == '__main__':\n"
            "    _sol = Solution()\n"
            "    _methods = [m for m in dir(_sol) if not m.startswith('_') and callable(getattr(_sol, m))]\n"
            "    if not _methods:\n"
            "        raise RuntimeError('No public method found on Solution')\n"
            "    _fn = getattr(_sol, _methods[0])\n"
            "    _kwargs = {\n"
            + "\n".join(kwargs_lines)
            + "\n    }\n"
            "    _result = _fn(**_kwargs)\n"
            "    print(json.dumps(_result, separators=(',', ':')))\n"
        )
        return preamble + source_code + runner, "", _normalize_expected_for_json(expected_output)

    if language_id == 63 and _should_wrap_js(source_code, stdin):
        fn_match = re.search(
            r"(?:var|let|const)\s+([A-Za-z_]\w*)\s*=\s*function|function\s+([A-Za-z_]\w*)\s*\(",
            source_code,
        )
        fn_name = (fn_match.group(1) or fn_match.group(2)) if fn_match else None
        if fn_name:
            assignments = _split_top_level_assignments(stdin)
            args_expr = ", ".join(val for _, val in assignments)
            runner = (
                f"\n\n// --- Auto-generated LeetCode test runner ---\n"
                f"const _result = {fn_name}({args_expr});\n"
                f"console.log(JSON.stringify(_result));\n"
            )
            return source_code + runner, "", _normalize_expected_for_json(expected_output)

    if language_id == 54 and _should_wrap_cpp(source_code, stdin):
        wrapped = _wrap_cpp(source_code, stdin)
        if wrapped:
            return wrapped, "", _normalize_expected_for_json(expected_output)

    if language_id == 62 and _should_wrap_java(source_code, stdin):
        wrapped = _wrap_java(source_code, stdin)
        if wrapped:
            return wrapped, "", _normalize_expected_for_json(expected_output)

    return source_code, stdin, expected_output
