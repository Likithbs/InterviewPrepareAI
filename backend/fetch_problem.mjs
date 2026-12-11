import { LeetCode } from "leetcode-query";

const slug = process.argv[2];
if (!slug) {
    console.error(JSON.stringify({ error: "No slug provided" }));
    process.exit(1);
}

function decodeHtmlEntities(text) {
    return text
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function parseExamples(htmlContent) {
    if (!htmlContent) return [];
    const plain = decodeHtmlEntities(
        htmlContent
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/p>/gi, "\n")
            .replace(/<\/pre>/gi, "\n")
            .replace(/<[^>]+>/g, "")
    );

    const examples = [];
    const regex = /Input:\s*([\s\S]*?)\s*Output:\s*([^\n\r]+)/g;
    let match;
    while ((match = regex.exec(plain)) !== null) {
        const input = match[1].trim();
        const output = match[2].trim();
        if (input || output) {
            examples.push({ input, output });
        }
    }
    return examples;
}

try {
    const lc = new LeetCode();
    const problem = await lc.problem(slug);

    if (!problem) {
        console.error(JSON.stringify({ error: `Problem not found: ${slug}` }));
        process.exit(1);
    }

    const codeStubs = {};
    const langMap = ["python3", "python", "java", "cpp", "javascript", "c", "typescript", "go"];
    for (const snippet of problem.codeSnippets || []) {
        if (langMap.includes(snippet.langSlug)) {
            codeStubs[snippet.langSlug] = snippet.code;
        }
    }

    const tags = (problem.topicTags || []).map((t) => t.name);
    const examples = parseExamples(problem.content || "");

    const result = {
        title: problem.title || "",
        slug: problem.titleSlug || slug,
        difficulty: problem.difficulty || "Medium",
        description: problem.content || "",
        examples,
        constraints: [],
        code_stubs: codeStubs,
        tags,
        hints: problem.hints || [],
        sample_test_case: problem.exampleTestcases || "",
    };

    console.log(JSON.stringify(result));
} catch (err) {
    console.error(JSON.stringify({ error: err.message || "Unknown error" }));
    process.exit(1);
}
