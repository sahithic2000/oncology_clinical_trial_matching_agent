import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";

import type {
  EvaluationStatus,
  StructuredCriterion,
} from "@/lib/rules";

type SemanticEvaluationRequest = {
  patient: {
    patientId?: string;
    patientName?: string;
    facts: Record<string, unknown>;
    sourceEvidence?: Record<string, unknown>;
  };

  criteria: StructuredCriterion[];
};

type SemanticResult = {
  criterionId: string;
  description: string;
  status: EvaluationStatus;
  reason: string;
  patientEvidence?: unknown;
  sourceText: string;
  hardExclusion: boolean;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  source: "LLM";
};

type ClaudeSemanticResult = {
  criterionId?: string;
  status?: EvaluationStatus;
  reason?: string;
  patientEvidence?: unknown;
  confidence?: "HIGH" | "MEDIUM" | "LOW";
};

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const VALID_STATUSES: EvaluationStatus[] = [
  "PASS",
  "FAIL",
  "UNKNOWN",
  "NEEDS_REVIEW",
];

export async function POST(request: NextRequest) {
  try {
    const body =
      (await request.json()) as SemanticEvaluationRequest;

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        {
          error: "ANTHROPIC_API_KEY is not configured.",
        },
        {
          status: 500,
        }
      );
    }

    if (!body.patient?.facts) {
      return NextResponse.json(
        {
          error: "Normalized patient facts are required.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      !Array.isArray(body.criteria) ||
      body.criteria.length === 0
    ) {
      return NextResponse.json(
        {
          results: [],
          totalResults: 0,
        }
      );
    }

    const prompt = buildPrompt(
      body.patient,
      body.criteria
    );

    const response =
      await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 5000,
        temperature: 0,

        messages: [
          {
            role: "user",
            content: prompt,
          },
        ],
      });

    const text =
      extractText(response.content);

    const parsed =
      parseJsonSafely(text);

    if (!Array.isArray(parsed)) {
      throw new Error(
        "Claude did not return an array of semantic evaluations."
      );
    }

    const results =
      body.criteria.map((criterion) => {
        const raw =
          parsed.find(
            (item) =>
              typeof item === "object" &&
              item !== null &&
              "criterionId" in item &&
              (item as ClaudeSemanticResult)
                .criterionId === criterion.id
          ) as ClaudeSemanticResult | undefined;

        return sanitizeSemanticResult(
          raw,
          criterion,
          body.patient
        );
      });

    return NextResponse.json({
      patient: {
        patientId:
          body.patient.patientId ?? null,

        patientName:
          body.patient.patientName ?? null,
      },

      results,

      totalResults:
        results.length,

      disclaimer:
        "Research pre-screening only. Semantic evaluations do not determine final clinical trial eligibility. Final eligibility must be confirmed by the study team.",
    });
  } catch (error) {
    console.error(
      "Semantic evaluation error:",
      error
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to evaluate semantic criteria.",
      },
      {
        status: 500,
      }
    );
  }
}

function buildPrompt(
  patient: SemanticEvaluationRequest["patient"],
  criteria: StructuredCriterion[]
) {
  return `
You are a clinical trial pre-screening semantic evaluation engine.

Your task is to evaluate ONLY the supplied unresolved trial criteria against the supplied patient evidence.

You are NOT determining final eligibility.

You must be conservative, evidence-grounded, and explicit about uncertainty.

PATIENT NAME:
${patient.patientName ?? "Unknown"}

NORMALIZED PATIENT FACTS:
${JSON.stringify(patient.facts, null, 2)}

SOURCE EVIDENCE:
${JSON.stringify(
  patient.sourceEvidence ?? {},
  null,
  2
)}

CRITERIA TO EVALUATE:
${JSON.stringify(criteria, null, 2)}

Return ONLY valid JSON.

Return an array with this exact structure:

[
  {
    "criterionId": "criterion-id",
    "status": "PASS | FAIL | UNKNOWN | NEEDS_REVIEW",
    "reason": "Concise explanation grounded only in available evidence",
    "patientEvidence": "Relevant evidence used for the conclusion",
    "confidence": "HIGH | MEDIUM | LOW"
  }
]

RULES:

1. NEVER invent patient facts.

2. If required evidence is absent:
status = "UNKNOWN"

3. If evidence exists but the criterion requires a clinician or study-team judgment that cannot be resolved safely:
status = "NEEDS_REVIEW"

4. Use PASS only when available patient evidence clearly supports the criterion.

5. Use FAIL only when available patient evidence clearly contradicts the criterion.

6. For exclusion criteria:
- If the excluded condition is clearly present, return FAIL.
- If the exclusion specifically refers to "active", "untreated", "uncontrolled", or similar qualifiers, preserve those distinctions.
- Do not fail a patient merely because a related condition exists.

Example:

Criterion:
"Active or untreated CNS metastases excluded"

Patient:
"Stable treated brain metastases"

This should generally NOT be an automatic FAIL.

Depending on the exact evidence, return PASS or NEEDS_REVIEW.

7. For terminology equivalence:

Examples:
- "NSCLC" and "non-small cell lung cancer" may be semantically equivalent.
- "EGFR exon 19 deletion" is an EGFR mutation.

Use the patient evidence to assess equivalence.

8. For biomarkers:
Do not infer mutation status from disease name alone.

Use molecular/pathology evidence when available.

9. For treatment history:
Receiving a drug is not automatically equivalent to:
- progressing on the drug
- completing washout
- intolerance
- response
unless explicitly supported by evidence.

10. Missing information is UNKNOWN, not FAIL.

11. Do not use outside medical knowledge to invent undocumented facts.
You may use standard medical terminology equivalence where necessary to interpret provided evidence.

12. patientEvidence should quote or summarize only the relevant evidence used.

13. Return exactly one result for each supplied criterion.

14. Return JSON only.
`;
}

function extractText(
  content: Anthropic.Messages.ContentBlock[]
): string {
  return content
    .filter(
      (
        block
      ): block is Anthropic.Messages.TextBlock =>
        block.type === "text"
    )
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function parseJsonSafely(
  text: string
): unknown {
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  return JSON.parse(cleaned);
}

function sanitizeSemanticResult(
  raw: ClaudeSemanticResult | undefined,
  criterion: StructuredCriterion,
  patient: SemanticEvaluationRequest["patient"]
): SemanticResult {
  if (
    !raw ||
    !raw.status ||
    !VALID_STATUSES.includes(raw.status)
  ) {
    return {
      criterionId:
        criterion.id,

      description:
        criterion.description,

      status:
        "NEEDS_REVIEW",

      reason:
        "The semantic evaluator did not return a valid structured result for this criterion.",

      patientEvidence:
        criterion.field
          ? getNestedValue(
              patient.facts,
              criterion.field
            )
          : undefined,

      sourceText:
        criterion.sourceText,

      hardExclusion:
        criterion.hardExclusion,

      confidence:
        "LOW",

      source:
        "LLM",
    };
  }

  return {
    criterionId:
      criterion.id,

    description:
      criterion.description,

    status:
      raw.status,

    reason:
      raw.reason ??
      "Semantic criterion evaluated using available patient evidence.",

    patientEvidence:
      raw.patientEvidence ??
      (
        criterion.field
          ? getNestedValue(
              patient.facts,
              criterion.field
            )
          : undefined
      ),

    sourceText:
      criterion.sourceText,

    hardExclusion:
      criterion.hardExclusion,

    confidence:
      raw.confidence ??
      "MEDIUM",

    source:
      "LLM",
  };
}

function getNestedValue(
  object: unknown,
  path: string
): unknown {
  if (
    !object ||
    typeof object !== "object" ||
    !path
  ) {
    return undefined;
  }

  const keys =
    path
      .split(".")
      .filter(Boolean);

  let current:
    unknown =
    object;

  for (
    const key of keys
  ) {
    if (
      current === null ||
      current === undefined ||
      typeof current !== "object"
    ) {
      return undefined;
    }

    const record =
      current as Record<
        string,
        unknown
      >;

    if (!(key in record)) {
      return undefined;
    }

    current =
      record[key];
  }

  return current;
}