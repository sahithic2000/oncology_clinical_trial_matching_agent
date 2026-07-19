import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";

import type {
  RuleOperator,
  StructuredCriterion,
} from "@/lib/rules";

type ParseCriteriaRequest = {
  trialId?: string;
  eligibilityCriteria: string;
};

type ClaudeCriterion = {
  id?: string;
  description?: string;
  field?: string | null;
  operator?: RuleOperator;
  value?: unknown;
  unit?: string | null;
  category?: StructuredCriterion["category"];
  hardExclusion?: boolean;
  sourceText?: string;
};

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const NUMERIC_OPERATORS: RuleOperator[] = [
  "GREATER_THAN",
  "GREATER_THAN_OR_EQUAL",
  "LESS_THAN",
  "LESS_THAN_OR_EQUAL",
];

const VALID_OPERATORS: RuleOperator[] = [
  "GREATER_THAN",
  "GREATER_THAN_OR_EQUAL",
  "LESS_THAN",
  "LESS_THAN_OR_EQUAL",
  "EQUALS",
  "NOT_EQUALS",
  "CONTAINS",
  "NOT_CONTAINS",
  "IN",
  "NOT_IN",
  "EXISTS",
  "NOT_EXISTS",
  "SEMANTIC",
];

const MAX_CRITERIA = 20;

export async function POST(request: NextRequest) {
  try {
    const body =
      (await request.json()) as ParseCriteriaRequest;

    if (!body.eligibilityCriteria?.trim()) {
      return NextResponse.json(
        {
          error:
            "Eligibility criteria text is required.",
        },
        {
          status: 400,
        }
      );
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        {
          error:
            "ANTHROPIC_API_KEY is not configured.",
        },
        {
          status: 500,
        }
      );
    }

    // -------------------------------------------------------
    // First attempt
    // -------------------------------------------------------

    const firstPrompt =
      buildPrompt(
        body.eligibilityCriteria,
        body.trialId
      );

    let text =
      await callClaude(firstPrompt);

    let parsed:
      unknown;

    try {
      parsed =
        parseJsonSafely(text);
    } catch (firstParseError) {
      console.warn(
        "Initial criteria JSON parse failed. Retrying with compact-output prompt.",
        firstParseError
      );

      // -----------------------------------------------------
      // Retry once with stricter, shorter output instruction
      // -----------------------------------------------------

      const retryPrompt =
        buildRetryPrompt(
          body.eligibilityCriteria,
          body.trialId
        );

      text =
        await callClaude(retryPrompt);

      try {
        parsed =
          parseJsonSafely(text);
      } catch (retryParseError) {
        console.error(
          "Criteria parsing failed after retry:",
          retryParseError
        );

        throw retryParseError;
      }
    }

    if (!Array.isArray(parsed)) {
      throw new Error(
        "Claude did not return an array of criteria."
      );
    }

    const criteria = parsed
      .slice(
        0,
        MAX_CRITERIA
      )
      .map(
        (
          criterion,
          index
        ) =>
          sanitizeCriterion(
            criterion as ClaudeCriterion,
            index
          )
      )
      .filter(
        (
          criterion
        ): criterion is StructuredCriterion =>
          criterion !== null
      );

    return NextResponse.json({
      trialId:
        body.trialId ??
        null,

      criteria,

      totalCriteria:
        criteria.length,

      truncatedToMaximum:
        parsed.length >
        MAX_CRITERIA,
    });
  } catch (error) {
    console.error(
      "Criteria parsing error:",
      error
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to parse trial eligibility criteria.",
      },
      {
        status: 500,
      }
    );
  }
}

// ============================================================
// CLAUDE CALL
// ============================================================

async function callClaude(
  prompt: string
): Promise<string> {
  const response =
    await anthropic.messages.create({
      model:
        "claude-sonnet-4-5",

      max_tokens:
        3500,

      temperature:
        0,

      messages: [
        {
          role: "user",
          content: prompt,
        },
      ],
    });

  return extractText(
    response.content
  );
}

// ============================================================
// PRIMARY PROMPT
// ============================================================

function buildPrompt(
  eligibilityCriteria: string,
  trialId?: string
) {
  return `
You are a clinical trial eligibility criteria extraction engine.

Your job is NOT to determine patient eligibility.

Your only job is to convert free-text clinical trial inclusion and exclusion criteria into a compact structured JSON array.

TRIAL ID:
${trialId ?? "Unknown"}

ELIGIBILITY TEXT:
"""
${eligibilityCriteria}
"""

RETURN ONLY VALID JSON.

Do not include markdown.
Do not include explanations outside JSON.

IMPORTANT OUTPUT LIMITS:

- Return at most ${MAX_CRITERIA} clinically meaningful criteria.
- Prefer the most important eligibility criteria.
- Do not split minor sentence fragments unnecessarily.
- Keep "description" concise.
- Keep "sourceText" concise and under 250 characters.
- Do not copy long paragraphs into sourceText.
- Prefer criteria most relevant to actual screening:
  demographics,
  diagnosis,
  cancer stage,
  biomarkers,
  performance status,
  prior therapy,
  major labs,
  organ function,
  CNS disease,
  infections,
  washout periods,
  and major exclusions.

Return an array using this structure:

[
  {
    "id": "criterion-1",
    "description": "Concise human-readable criterion",
    "field": "normalized.patient.field.path OR null",
    "operator": "GREATER_THAN | GREATER_THAN_OR_EQUAL | LESS_THAN | LESS_THAN_OR_EQUAL | EQUALS | NOT_EQUALS | CONTAINS | NOT_CONTAINS | IN | NOT_IN | EXISTS | NOT_EXISTS | SEMANTIC",
    "value": "comparison value, number, array, boolean, or null",
    "unit": "unit if relevant, otherwise null",
    "category": "DEMOGRAPHIC | DIAGNOSIS | PERFORMANCE_STATUS | LAB | BIOMARKER | PRIOR_THERAPY | EXCLUSION | OTHER",
    "hardExclusion": false,
    "sourceText": "Concise source criterion, under 250 characters"
  }
]

NORMALIZED PATIENT MODEL:

Demographics:
age
sex

Performance:
ecog

Disease:
cancerType
stage
diagnoses
conditions

Molecular evidence:
molecularEvidence
diagnosticReports

Treatment history:
priorTherapies

Dynamic observations:
labs.<normalizedObservationKey>.value

Examples:
labs.platelets.value
labs.hemoglobin.value
labs.anc.value
labs.creatinine.value
labs.creatinineClearance.value
labs.egfr.value
labs.totalBilirubin.value
labs.ast.value
labs.alt.value
labs.albumin.value
labs.potassium.value
labs.lvef.value
labs.qtc.value

IMPORTANT LAB RULE:

Dynamic lab observations are stored like:

{
  "value": 182,
  "unit": "10*3/uL",
  "originalLabel": "Platelets"
}

Therefore numeric lab criteria MUST point to:

labs.<key>.value

NOT:

labs.<key>

DETERMINISTIC CRITERIA:

Use deterministic operators only when the requirement can be safely reduced to a direct structured comparison.

Examples:

Age >= 18

{
  "field": "age",
  "operator": "GREATER_THAN_OR_EQUAL",
  "value": 18,
  "unit": "years",
  "category": "DEMOGRAPHIC"
}

ECOG 0-1

{
  "field": "ecog",
  "operator": "LESS_THAN_OR_EQUAL",
  "value": 1,
  "category": "PERFORMANCE_STATUS"
}

Platelets >= 100,000/uL

{
  "field": "labs.platelets.value",
  "operator": "GREATER_THAN_OR_EQUAL",
  "value": 100000,
  "unit": "/uL",
  "category": "LAB"
}

SEMANTIC CRITERIA:

Use SEMANTIC whenever clinical or contextual interpretation is required.

This includes:

- cancer terminology equivalence
- histologic equivalence
- biomarker interpretation
- molecular equivalence
- disease progression after therapy
- treatment sequencing
- active vs treated/stable CNS metastases
- uncontrolled infection
- adequate organ function without explicit thresholds
- treatment toxicity recovery
- washout-period logic
- medically significant disease
- ambiguous clinical terminology

Examples:

"Histologically confirmed EGFR-mutated non-small cell lung cancer"

Use:
field = "cancerType"
operator = "SEMANTIC"

If molecular status is separately relevant:
field = "molecularEvidence"
operator = "SEMANTIC"

"Active or untreated CNS metastases excluded"

Use:
operator = "SEMANTIC"
hardExclusion = true

SAFETY RULES:

1. Never invent thresholds.

2. Missing information is not failure.

3. Preserve distinctions:
active
untreated
treated
stable
progressive
controlled
uncontrolled

4. Break independent numeric criteria into separate items.

5. Exclusion criteria should generally use:
hardExclusion = true
when satisfying the criterion may disqualify the patient.

6. Inclusion criteria should generally use:
hardExclusion = false

7. Preserve only concise source wording in sourceText.

8. Maximum ${MAX_CRITERIA} criteria.

9. Return JSON only.
`;
}

// ============================================================
// RETRY PROMPT
// ============================================================

function buildRetryPrompt(
  eligibilityCriteria: string,
  trialId?: string
) {
  return `
Your previous response could not be parsed as valid JSON.

Return a NEW response.

You are extracting clinical trial eligibility criteria only.

TRIAL ID:
${trialId ?? "Unknown"}

ELIGIBILITY TEXT:
"""
${eligibilityCriteria}
"""

STRICT REQUIREMENTS:

- Return ONLY one valid JSON array.
- Maximum ${MAX_CRITERIA} criteria.
- No markdown.
- No commentary.
- No code fences.
- Keep each description under 120 characters.
- Keep each sourceText under 180 characters.
- Do not copy long paragraphs.
- Extract only the most clinically important inclusion and exclusion criteria.
- Preserve explicit numeric thresholds.
- Use SEMANTIC for nuanced clinical interpretation.
- Do not invent criteria.

Use this object structure:

[
  {
    "id": "criterion-1",
    "description": "Concise criterion",
    "field": "field.path OR null",
    "operator": "GREATER_THAN | GREATER_THAN_OR_EQUAL | LESS_THAN | LESS_THAN_OR_EQUAL | EQUALS | NOT_EQUALS | CONTAINS | NOT_CONTAINS | IN | NOT_IN | EXISTS | NOT_EXISTS | SEMANTIC",
    "value": null,
    "unit": null,
    "category": "DEMOGRAPHIC | DIAGNOSIS | PERFORMANCE_STATUS | LAB | BIOMARKER | PRIOR_THERAPY | EXCLUSION | OTHER",
    "hardExclusion": false,
    "sourceText": "Concise original requirement"
  }
]

Remember:

Numeric labs:
labs.<key>.value

Diagnosis equivalence:
SEMANTIC

Biomarker interpretation:
SEMANTIC

Nuanced exclusions:
SEMANTIC

Return JSON only.
`;
}

// ============================================================
// RESPONSE EXTRACTION
// ============================================================

function extractText(
  content: Anthropic.Messages.ContentBlock[]
): string {
  return content
    .filter(
      (
        block
      ): block is Anthropic.Messages.TextBlock =>
        block.type ===
        "text"
    )
    .map(
      (block) =>
        block.text
    )
    .join("\n")
    .trim();
}

// ============================================================
// JSON PARSING
// ============================================================

function parseJsonSafely(
  text: string
): unknown {
  let cleaned =
    text.trim();

  // Remove code fences.
  cleaned =
    cleaned
      .replace(
        /^```json\s*/i,
        ""
      )
      .replace(
        /^```\s*/i,
        ""
      )
      .replace(
        /```$/i,
        ""
      )
      .trim();

  /**
   * Sometimes an LLM may include a small amount of text
   * before or after the JSON array.
   *
   * Extract from the first "[" through the last "]".
   */
  const firstBracket =
    cleaned.indexOf(
      "["
    );

  const lastBracket =
    cleaned.lastIndexOf(
      "]"
    );

  if (
    firstBracket !==
      -1 &&
    lastBracket !==
      -1 &&
    lastBracket >
      firstBracket
  ) {
    cleaned =
      cleaned.slice(
        firstBracket,
        lastBracket + 1
      );
  }

  return JSON.parse(
    cleaned
  );
}

// ============================================================
// SANITIZER
// ============================================================

function sanitizeCriterion(
  raw: ClaudeCriterion,
  index: number
): StructuredCriterion | null {
  if (
    !raw.description ||
    !raw.operator
  ) {
    return null;
  }

  if (
    !VALID_OPERATORS.includes(
      raw.operator
    )
  ) {
    return null;
  }

  let operator =
    raw.operator;

  let field =
    typeof raw.field ===
      "string"
      ? raw.field.trim()
      : undefined;

  let category =
    raw.category ??
    "OTHER";

  // ----------------------------------------------------------
  // SAFEGUARD 1
  // Numeric lab fields must end with .value
  // ----------------------------------------------------------

  if (
    field &&
    field.startsWith(
      "labs."
    ) &&
    NUMERIC_OPERATORS.includes(
      operator
    ) &&
    !field.endsWith(
      ".value"
    )
  ) {
    field =
      `${field}.value`;
  }

  // ----------------------------------------------------------
  // SAFEGUARD 2
  // Diagnosis equivalence should be semantic
  // ----------------------------------------------------------

  if (
    category ===
      "DIAGNOSIS" &&
    (
      operator ===
        "EQUALS" ||
      operator ===
        "CONTAINS" ||
      operator ===
        "IN"
    )
  ) {
    operator =
      "SEMANTIC";
  }

  // ----------------------------------------------------------
  // SAFEGUARD 3
  // Biomarkers should be semantic
  // ----------------------------------------------------------

  if (
    category ===
    "BIOMARKER"
  ) {
    operator =
      "SEMANTIC";

    if (
      !field ||
      field ===
        "biomarkers"
    ) {
      field =
        "molecularEvidence";
    }
  }

  // ----------------------------------------------------------
  // SAFEGUARD 4
  // Old biomarker path repair
  // ----------------------------------------------------------

  if (
    field ===
    "biomarkers"
  ) {
    field =
      "molecularEvidence";

    operator =
      "SEMANTIC";

    category =
      "BIOMARKER";
  }

  // ----------------------------------------------------------
  // SAFEGUARD 5
  // Brain/CNS criteria should remain semantic
  // ----------------------------------------------------------

  if (
    field ===
      "brainMetastases"
  ) {
    operator =
      "SEMANTIC";
  }

  return {
    id:
      raw.id ??
      `criterion-${index + 1}`,

    description:
      truncateText(
        raw.description,
        160
      ),

    field,

    operator,

    value:
      raw.value,

    unit:
      typeof raw.unit ===
        "string"
        ? raw.unit
        : undefined,

    category,

    hardExclusion:
      Boolean(
        raw.hardExclusion
      ),

    sourceText:
      truncateText(
        raw.sourceText ??
          raw.description,
        250
      ),
  };
}

// ============================================================
// HELPERS
// ============================================================

function truncateText(
  value: string,
  maxLength: number
): string {
  const cleaned =
    value.trim();

  if (
    cleaned.length <=
    maxLength
  ) {
    return cleaned;
  }

  return `${cleaned.slice(
    0,
    maxLength - 3
  )}...`;
}