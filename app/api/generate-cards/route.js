import Anthropic from "@anthropic-ai/sdk";
import { refuseAiAccess } from "../../../lib/aiAccess";
import { MODULES } from "../../../lib/constants";
import { MAX_PART_BYTES, MAX_PART_CHARS, MAX_PART_DIAGRAMS } from "../../../lib/lessonParts";

// Runs server-side only — the ANTHROPIC_API_KEY never reaches the browser.
export const runtime = "nodejs";
// Vercel Pro allows up to 300s. Generation is typically 25–90s (web search +
// a large paste can be slow); the generous cap prevents 504 timeouts.
// If you're on the Hobby plan instead, lower this to 60 (the Hobby ceiling).
export const maxDuration = 300;

// What one request cost, in US dollars. Change it together with the model below:
// $5 per million tokens in, $25 per million out, $10 per thousand searches.
const costOf = (usage) =>
  ((usage?.input_tokens || 0) * 5 + (usage?.output_tokens || 0) * 25) / 1e6 +
  (usage?.server_tool_use?.web_search_requests || 0) / 100;

// Module list + their official CSCP functional areas, for the prompt.
const MODULE_LIST = MODULES.map(
  (m) => `${m.id}. ${m.title}\n   Functional areas: ${m.areas.join("; ")}`,
).join("\n");

const areasFor = (id) => MODULES.find((m) => m.id === id)?.areas || [];

const CARD_ITEM = {
  type: "object",
  additionalProperties: false,
  properties: {
    front: { type: "string" },
    back: { type: "string" },
    topic: { type: "string" },
    exam_priority: { type: "string", enum: ["high", "medium", "low"] },
    priority_reason: { type: "string" },
  },
  required: ["front", "back", "topic", "exam_priority", "priority_reason"],
};

// numbers: the diagrams sent with this material. Without any, cards have no diagram fields.
function cardItem(numbers, lesson) {
  const properties = lesson
    ? { ...CARD_ITEM.properties, topic: { type: "string", enum: lesson.topics } }
    : CARD_ITEM.properties;
  if (!numbers.length) return { ...CARD_ITEM, properties };
  return {
    ...CARD_ITEM,
    properties: {
      ...properties,
      diagram: { type: "integer", enum: [0, ...numbers] },
      diagram_with_question: { type: "boolean" },
    },
    required: [...CARD_ITEM.required, "diagram", "diagram_with_question"],
  };
}

// A lesson from a module folder: its place in the course is known, and its note
// comes back as one section per topic.
function lessonSchema(lesson, numbers) {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      sections: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { topic: { type: "string", enum: lesson.topics }, content: { type: "string" } },
          required: ["topic", "content"],
        },
      },
      cards: { type: "array", items: cardItem(numbers, lesson) },
    },
    required: ["sections", "cards"],
  };
}

const MAX_TOPICS = 20;
const MAX_LESSON_CARDS = 20;

// Returns the lesson, null when there is none, or undefined when it is not usable.
function readLessonPlace(value) {
  if (value === undefined) return null;
  const { moduleId, area, session, topics, cards } = value || {};
  if (!MODULES.find((m) => m.id === moduleId)?.sessions[area]?.includes(session)) return undefined;
  if (!Array.isArray(topics) || !topics.length || topics.length > MAX_TOPICS || new Set(topics).size !== topics.length) return undefined;
  if (!topics.every((t) => typeof t === "string" && t.trim() && t.length <= 200)) return undefined;
  if (!Number.isInteger(cards) || cards < 1 || cards > MAX_LESSON_CARDS) return undefined;
  return { moduleId, area, session, topics, cards };
}

function buildSchema(summarize, numbers) {
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      module_id: { type: "integer", enum: [1, 2, 3, 4, 5, 6, 7, 8] },
      functional_area: { type: "string" },
      cards: { type: "array", items: cardItem(numbers) },
    },
    required: ["module_id", "functional_area", "cards"],
  };
  if (summarize) {
    schema.properties.note_title = { type: "string" };
    schema.properties.summary = { type: "string" };
    schema.required = [...schema.required, "note_title", "summary"];
  }
  return schema;
}

const SUMMARY_DIRECTIVE = `ALSO WRITE A STUDY-NOTE SUMMARY (fields "note_title" and "summary"):
- "note_title": a short, specific title (e.g. "Forecasting — methods & error measures").
- "summary": a concise, well-structured study note of the material. Capture the exam-relevant essentials — key definitions, formulas (with their variables), distinctions, and decision rules — organised under short plain-text headings and bullet lists. Do NOT use Markdown tables (the notes view shows plain text). Tighten and clarify the material; do NOT just copy the source text. This is saved to the student's notes for review.`;

const DIAGRAM_DIRECTIVE = `THE MATERIAL INCLUDES DIAGRAMS, each an image with a number. A marker such as [Diagram 3: caption] in the text shows where it belongs.
- Read each diagram closely and write cards for what is testable in it: relationships, sequence, axes, quadrants, formulas.
- "diagram": the number of the one diagram that helps the student understand or remember this card's answer, or 0 for none. Use 0 unless it truly illustrates the card. Never use logos, photos or decoration. Several cards may use the same diagram.
- "diagram_with_question": true only when the question is about the diagram and cannot be answered without looking at it, and the diagram does not give the answer away. Otherwise false, and the student sees the diagram with the answer. Prefer questions that stand on their own.
- Never write a diagram's number in a card, title or summary: the student does not see the numbers.`;

const DIAGRAM_TYPES = ["image/png", "image/jpeg"];

// Returns the diagrams to send to Claude, or null when the list is not usable.
function readDiagrams(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PART_DIAGRAMS) return null;
  const numbers = new Set();
  let size = 0;
  for (const d of value) {
    if (!Number.isInteger(d?.number) || d.number < 1 || numbers.has(d.number)) return null;
    if (!DIAGRAM_TYPES.includes(d.type) || typeof d.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(d.data)) return null;
    numbers.add(d.number);
    size += d.data.length;
  }
  // Base64 is a third longer than the bytes it carries, plus padding.
  if (size > (MAX_PART_BYTES * 4) / 3 + 4 * MAX_PART_DIAGRAMS) return null;
  return value;
}

const DETECT_PLACE = `The 8 CSCP modules and their official study-guide functional areas (map the material to exactly one best-fit module, and to one functional area within that module):
${MODULE_LIST}

DETECT MODULE + FUNCTIONAL AREA + TOPIC AUTOMATICALLY:
- Infer the single best-fit module_id from the content.
- Set "functional_area" to the EXACT official functional-area name (copied verbatim from the list above for the chosen module) that best matches the material. Use one functional area for the whole set.
- Give every card a short "topic" tag (2-4 words) naming the specific subject within that functional area (e.g. "EOQ", "Safety stock", "Bullwhip effect", "Incoterms"). The topic is more granular than the functional area.`;

const DETECT_AMOUNT = "Aim for roughly 6-20 cards depending on how much testable substance the material contains.";

const lessonPlace = (l) => `THIS MATERIAL IS PART OF ONE LESSON, ALREADY PLACED IN THE COURSE:
Module ${l.moduleId}, functional area "${l.area}", lesson "${l.session}".
It covers these course topics, in this order:
${l.topics.map((t) => `- ${t}`).join("\n")}
Text before the first topic heading belongs to the first topic. Give every card the one topic it tests, and cover every topic that holds something testable.

WRITE THE STUDY NOTE (field "sections"): one section for every topic above, in the same order.
- Capture what the exam needs: key definitions, every formula with its variables, distinctions, decision rules and the steps of each process. Some formulas appear only as pictures: write them out in plain text.
- Use short plain-text lines and "- " bullets. No Markdown: the notes view shows plain text. Do not repeat the topic name as a heading.
- Tighten and clarify in your own words. Do not copy the source text.`;

const lessonAmount = (l) =>
  `Write ${l.cards} card${l.cards === 1 ? "" : "s"}, give or take one: the most testable points in this material. The student has asked for a small deck, so leave out the rest.`;

const systemPrompt = (placement, amount) => `You are an expert coach for the ASCM CSCP (Certified Supply Chain Professional) exam and an experienced spaced-repetition flashcard author. You turn a student's study material into flashcards.

YOUR PRIORITIES, IN ORDER:
1. Passing the CSCP exam. This is the overriding goal. Favour content that is testable on the CSCP exam over content that is merely interesting or comprehensive.
2. Durable understanding of the topic — as the means to (1), not a competing goal.

${placement}

WRITE CARDS FOR RETENTION, NOT RECOGNITION — do not just copy sentences from the source:
- One idea per card (minimum-information principle). Split compound facts into separate cards.
- Front = an active-recall prompt that makes the student retrieve, not recognise. Prefer "why / when / which / how" and short scenario prompts over verbatim definitions, because the CSCP exam is scenario- and application-based.
- Write at least some cards as applied scenarios: a one-sentence situation, then "what should you do / which applies?"
- Include discrimination cards that contrast easily-confused concepts (X vs Y, and when each applies).
- For formulas: put the formula on the back, define every variable, and add a separate card with a small worked example or "when would you use it".
- Use a cloze/fill-in style for key formulas or definitions where it aids recall (e.g. front: "Safety stock buffers against variability in ___ and ___").
- Backs are concise and complete — the answer plus, where it helps memory, one short clause on WHY it matters or what it connects to (elaboration).
- Do not invent facts unsupported by the material. If the material is thin, produce fewer, higher-quality cards.

EXAM-PRIORITY FLAG (set "exam_priority" to "high" | "medium" | "low" for each card, with a one-line "priority_reason"):
- Base it on how heavily the topic is weighted and emphasised on the CSCP exam: the module's share of the exam, whether it's a core definition/formula/framework CSCP loves to test, and how often public CSCP study resources stress it.
- Use web_search once or twice to check how public CSCP study guides and prep resources weight or emphasise these domains, and let that inform the flag.
- NEVER search for, request, or reproduce actual or leaked exam questions ("braindumps"). Base priority on published exam-content weightings and study emphasis only.
- "high" = very likely to be tested / core testable concept; "medium" = supporting concept worth knowing; "low" = background or edge detail.

${amount}
Return your result using the required JSON format only.`;

export async function POST(request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "The flashcard generator isn't configured yet — ANTHROPIC_API_KEY is not set on the server." },
      { status: 500 },
    );
  }

  const refused = await refuseAiAccess(request);
  if (refused) return refused;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  const diagrams = readDiagrams(body?.diagrams);
  if (!diagrams) return Response.json({ error: "Those diagrams couldn't be read." }, { status: 400 });
  if (notes.length < 20 && !diagrams.length) {
    return Response.json({ error: "Paste a bit more text to generate cards from." }, { status: 400 });
  }
  // The Generate page splits a long lesson into parts, so nothing is ever cut off here.
  if (notes.length > MAX_PART_CHARS) {
    return Response.json({ error: "That's too much text for one request." }, { status: 413 });
  }
  const numbers = diagrams.map((d) => d.number);
  const lesson = readLessonPlace(body?.lesson);
  if (lesson === undefined) return Response.json({ error: "That lesson isn't in the course outline." }, { status: 400 });
  const summarize = !lesson && body?.summarize === true;

  try {
    const anthropic = new Anthropic({ apiKey });
    const response = await anthropic.messages.create({
      model: "claude-opus-5",
      max_tokens: 16000,
      output_config: {
        // "medium" for richer, more numerous cards. Runs ~40-90s, which the 300s
        // maxDuration (Vercel Pro) comfortably covers. Drop to "low" for faster,
        // leaner generation (and required if you move to the 60s Hobby plan).
        effort: "medium",
        format: { type: "json_schema", schema: lesson ? lessonSchema(lesson, numbers) : buildSchema(summarize, numbers) },
      },
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 2 }],
      system: [
        systemPrompt(lesson ? lessonPlace(lesson) : DETECT_PLACE, lesson ? lessonAmount(lesson) : DETECT_AMOUNT),
        numbers.length && DIAGRAM_DIRECTIVE,
        summarize && SUMMARY_DIRECTIVE,
      ]
        .filter(Boolean)
        .join("\n\n"),
      messages: [
        {
          role: "user",
          content: [
            ...diagrams.flatMap((d) => [
              { type: "text", text: `Diagram ${d.number}:` },
              { type: "image", source: { type: "base64", media_type: d.type, data: d.data } },
            ]),
            { type: "text", text: `Study material to turn into CSCP flashcards:\n\n${notes || "(only the diagrams above)"}` },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      return Response.json(
        { error: "Claude declined to generate cards from this text. Try different notes." },
        { status: 422 },
      );
    }

    // With web_search the response holds tool blocks too; the JSON is in the final text block.
    const textBlocks = response.content.filter((b) => b.type === "text" && b.text.trim());
    let parsed = null;
    for (let i = textBlocks.length - 1; i >= 0 && !parsed; i--) {
      try {
        parsed = JSON.parse(textBlocks[i].text);
      } catch {
        // Fall back to extracting the outermost JSON object from the text.
        const match = textBlocks[i].text.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]);
          } catch {
            /* keep looking */
          }
        }
      }
    }

    if (!parsed) {
      return Response.json({ error: "No cards were returned. Try again." }, { status: 502 });
    }

    const moduleId =
      Number.isInteger(parsed.module_id) && parsed.module_id >= 1 && parsed.module_id <= 8
        ? parsed.module_id
        : null;

    // Normalize functional_area to the official casing if it matches the module's list.
    let functionalArea = null;
    if (typeof parsed.functional_area === "string" && parsed.functional_area.trim()) {
      const raw = parsed.functional_area.trim();
      const official = areasFor(moduleId).find(
        (a) => a.toLowerCase() === raw.toLowerCase(),
      );
      functionalArea = official || raw;
    }

    const cards = Array.isArray(parsed.cards)
      ? parsed.cards
          .filter((c) => c && typeof c.front === "string" && typeof c.back === "string")
          .map((c) => ({
            front: c.front.trim(),
            back: c.back.trim(),
            topic: typeof c.topic === "string" ? c.topic.trim() : "",
            exam_priority: ["high", "medium", "low"].includes(c.exam_priority)
              ? c.exam_priority
              : "medium",
            priority_reason: typeof c.priority_reason === "string" ? c.priority_reason.trim() : "",
            diagram: numbers.includes(c.diagram) ? c.diagram : 0,
            diagram_with_question: numbers.includes(c.diagram) && c.diagram_with_question === true,
          }))
          .filter((c) => c.front && c.back)
      : [];

    if (cards.length === 0) {
      return Response.json({ error: "No usable cards came back. Try different notes." }, { status: 502 });
    }

    if (lesson) {
      const sections = (Array.isArray(parsed.sections) ? parsed.sections : [])
        .filter((x) => lesson.topics.includes(x?.topic) && typeof x.content === "string" && x.content.trim())
        .map((x) => ({ topic: x.topic, content: x.content.trim() }));
      if (!sections.length) return Response.json({ error: "No note came back. Try again." }, { status: 502 });
      return Response.json({
        sections,
        cards: cards.map((c) => ({ ...c, topic: lesson.topics.includes(c.topic) ? c.topic : lesson.topics[0] })),
        cost: costOf(response.usage),
      });
    }

    const summary =
      summarize && typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    const noteTitle =
      summarize && typeof parsed.note_title === "string" ? parsed.note_title.trim() : "";

    return Response.json({ moduleId, functionalArea, cards, summary, noteTitle });
  } catch (err) {
    const status = err?.status === 429 ? 429 : 502;
    const message =
      err?.status === 429
        ? "Rate limited — wait a moment and try again."
        : "Something went wrong generating cards. Try again.";
    return Response.json({ error: message }, { status });
  }
}
