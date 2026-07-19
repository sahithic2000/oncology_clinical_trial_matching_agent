import {
    normalizeForComparison,
  } from "@/lib/unit-normalization";
  
  // ============================================================
  // TYPES
  // ============================================================
  
  export type RuleOperator =
    | "GREATER_THAN"
    | "GREATER_THAN_OR_EQUAL"
    | "LESS_THAN"
    | "LESS_THAN_OR_EQUAL"
    | "EQUALS"
    | "NOT_EQUALS"
    | "CONTAINS"
    | "NOT_CONTAINS"
    | "IN"
    | "NOT_IN"
    | "EXISTS"
    | "NOT_EXISTS"
    | "SEMANTIC";
  
  export type CriterionCategory =
    | "DEMOGRAPHIC"
    | "DIAGNOSIS"
    | "PERFORMANCE_STATUS"
    | "LAB"
    | "BIOMARKER"
    | "PRIOR_THERAPY"
    | "EXCLUSION"
    | "OTHER";
  
  export type EvaluationStatus =
    | "PASS"
    | "FAIL"
    | "UNKNOWN"
    | "NEEDS_REVIEW";
  
  export type StructuredCriterion = {
    id: string;
    description: string;
    field?: string;
    operator: RuleOperator;
    value?: unknown;
    unit?: string;
    category: CriterionCategory;
    hardExclusion: boolean;
    sourceText: string;
  };
  
  export type NormalizedPatient = {
    patientId: string;
    patientName: string;
    facts: Record<string, unknown>;
    sourceEvidence?: Record<string, unknown>;
  };
  
  export type CriterionEvaluation = {
    criterionId: string;
    criterion: string;
    description: string;
  
    status: EvaluationStatus;
  
    category: CriterionCategory;
    hardExclusion: boolean;
  
    field?: string;
  
    patientValue?: unknown;
    patientEvidence?: unknown;
  
    requiredValue?: unknown;
    unit?: string;
  
    reason: string;
  
    sourceText: string;
  
    source:
  | "RULE_ENGINE"
  | "LLM";
    confidence: "HIGH" | "MEDIUM" | "LOW";
  };
  
  export type MatchScoreSummary = {
    score: number;
  
    category:
      | "HIGH POTENTIAL MATCH"
      | "MODERATE POTENTIAL MATCH"
      | "LOW POTENTIAL MATCH"
      | "INSUFFICIENT INFORMATION";
  
    counts: {
      pass: number;
      fail: number;
      unknown: number;
      needsReview: number;
    };
  
    totalCriteria: number;
    evaluatedCriteria: number;
    informationCompleteness: number;
  
    hasPotentialHardExclusion: boolean;
  
    // Kept for compatibility with newer UI/orchestrator code.
    matchedCriteria: number;
    failedCriteria: number;
    unknownCriteria: number;
    needsReviewCriteria: number;
    hardExclusionTriggered: boolean;
    rankingEligible: boolean;
  };
  
  // ============================================================
  // MAIN TRIAL EVALUATION
  // ============================================================
  
  export function evaluateTrialCriteria(
    patient: NormalizedPatient,
    criteria: StructuredCriterion[]
  ): CriterionEvaluation[] {
    return criteria.map((criterion) =>
      evaluateCriterion(patient, criterion)
    );
  }
  
  // ============================================================
  // SINGLE CRITERION EVALUATION
  // ============================================================
  
  export function evaluateCriterion(
    patient: NormalizedPatient,
    criterion: StructuredCriterion
  ): CriterionEvaluation {
    // ----------------------------------------------------------
    // SEMANTIC
    // ----------------------------------------------------------
  
    if (criterion.operator === "SEMANTIC") {
      const evidence = criterion.field
        ? getNestedValue(patient.facts, criterion.field)
        : undefined;
  
      return buildResult(
        criterion,
        "NEEDS_REVIEW",
        "This criterion requires contextual or semantic interpretation and should be evaluated by the LLM.",
        evidence
      );
    }
  
    // ----------------------------------------------------------
    // FIELD REQUIRED
    // ----------------------------------------------------------
  
    if (!criterion.field) {
      return buildResult(
        criterion,
        "NEEDS_REVIEW",
        "No normalized patient field was mapped to this criterion."
      );
    }
  
    const patientValue = getNestedValue(
      patient.facts,
      criterion.field
    );
  
    // ----------------------------------------------------------
    // EXISTS
    // ----------------------------------------------------------
  
    if (criterion.operator === "EXISTS") {
      const exists = valueExists(patientValue);
  
      return buildResult(
        criterion,
        exists ? "PASS" : "UNKNOWN",
        exists
          ? "The required patient information is present."
          : "The required patient information is not documented.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // NOT_EXISTS
    // ----------------------------------------------------------
  
    if (criterion.operator === "NOT_EXISTS") {
      const exists = valueExists(patientValue);
  
      return buildResult(
        criterion,
        exists ? "FAIL" : "UNKNOWN",
        exists
          ? "The patient record contains information relevant to this exclusion criterion."
          : "The patient record does not contain enough information to confirm absence.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // MISSING PATIENT DATA
    // ----------------------------------------------------------
  
    if (!valueExists(patientValue)) {
      return buildResult(
        criterion,
        "UNKNOWN",
        "The patient record does not contain enough information to evaluate this criterion.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // NUMERIC COMPARISONS + UNIT NORMALIZATION
    // ----------------------------------------------------------
  
    if (
      criterion.operator === "GREATER_THAN" ||
      criterion.operator === "GREATER_THAN_OR_EQUAL" ||
      criterion.operator === "LESS_THAN" ||
      criterion.operator === "LESS_THAN_OR_EQUAL"
    ) {
      let valueToCompare = patientValue;
      let requiredValue = criterion.value;
      let comparisonEvidence: unknown = patientValue;
  
      /**
       * Dynamic labs are stored like:
       *
       * labs.platelets.value
       * labs.platelets.unit
       */
      if (
        criterion.field.startsWith("labs.") &&
        criterion.field.endsWith(".value")
      ) {
        const unitPath = criterion.field.replace(
          /\.value$/,
          ".unit"
        );
  
        const patientUnit = getNestedValue(
          patient.facts,
          unitPath
        );
  
        const patientHasUnit = valueExists(patientUnit);
        const trialHasUnit = valueExists(criterion.unit);
  
        // Both sides have units: normalize before comparison.
        if (patientHasUnit && trialHasUnit) {
          const normalized = normalizeForComparison(
            patientValue,
            String(patientUnit),
            criterion.value,
            criterion.unit
          );
  
          if (!normalized) {
            return buildResult(
              criterion,
              "NEEDS_REVIEW",
              "The patient and trial values use units that could not be safely normalized for deterministic comparison.",
              {
                patientValue,
                patientUnit,
                requiredValue: criterion.value,
                requiredUnit: criterion.unit,
              }
            );
          }
  
          valueToCompare = normalized.patient.value;
          requiredValue = normalized.required.value;
  
          comparisonEvidence = {
            patientOriginal: {
              value: normalized.patient.originalValue,
              unit: normalized.patient.originalUnit,
            },
  
            patientNormalized: {
              value: normalized.patient.value,
              unit: normalized.patient.unit,
            },
  
            trialOriginal: {
              value: normalized.required.originalValue,
              unit: normalized.required.originalUnit,
            },
  
            trialNormalized: {
              value: normalized.required.value,
              unit: normalized.required.unit,
            },
          };
        }
  
        // One side has a unit and the other does not.
        else if (patientHasUnit !== trialHasUnit) {
          return buildResult(
            criterion,
            "NEEDS_REVIEW",
            "A numeric comparison could not be safely performed because unit information is missing on one side.",
            {
              patientValue,
              patientUnit: patientUnit ?? null,
              requiredValue: criterion.value,
              requiredUnit: criterion.unit ?? null,
            }
          );
        }
      }
  
      const result = compareNumbers(
        valueToCompare,
        requiredValue,
        criterion.operator
      );
  
      if (result === null) {
        return buildResult(
          criterion,
          "NEEDS_REVIEW",
          "The criterion appears numeric, but the patient or trial value could not be safely interpreted as a number.",
          comparisonEvidence
        );
      }
  
      return buildResult(
        criterion,
        result ? "PASS" : "FAIL",
        result
          ? "The patient's value satisfies the trial threshold after any required unit normalization."
          : "The patient's value does not satisfy the trial threshold after any required unit normalization.",
        comparisonEvidence
      );
    }
  
    // ----------------------------------------------------------
    // EQUALS
    // ----------------------------------------------------------
  
    if (criterion.operator === "EQUALS") {
      const result = valuesEqual(
        patientValue,
        criterion.value
      );
  
      return buildResult(
        criterion,
        result ? "PASS" : "FAIL",
        result
          ? "The patient value matches the required value."
          : "The patient value does not match the required value.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // NOT_EQUALS
    // ----------------------------------------------------------
  
    if (criterion.operator === "NOT_EQUALS") {
      const result = !valuesEqual(
        patientValue,
        criterion.value
      );
  
      return buildResult(
        criterion,
        result ? "PASS" : "FAIL",
        result
          ? "The patient value does not match the excluded value."
          : "The patient value matches the excluded value.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // CONTAINS
    // ----------------------------------------------------------
  
    if (criterion.operator === "CONTAINS") {
      const result = containsValue(
        patientValue,
        criterion.value
      );
  
      /**
       * Conservative behavior:
       *
       * A failed string match may mean terminology differs rather
       * than the clinical criterion truly failed.
       */
      return buildResult(
        criterion,
        result ? "PASS" : "NEEDS_REVIEW",
        result
          ? "The patient record contains the required value."
          : "No reliable deterministic text match was found. Semantic interpretation may be required.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // NOT_CONTAINS
    // ----------------------------------------------------------
  
    if (criterion.operator === "NOT_CONTAINS") {
      const found = containsValue(
        patientValue,
        criterion.value
      );
  
      if (found) {
        return buildResult(
          criterion,
          "FAIL",
          "The patient record contains information matching an exclusion criterion.",
          patientValue
        );
      }
  
      return buildResult(
        criterion,
        "UNKNOWN",
        "No matching exclusion was found in the available record, but absence cannot be confirmed.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // IN
    // ----------------------------------------------------------
  
    if (criterion.operator === "IN") {
      if (!Array.isArray(criterion.value)) {
        return buildResult(
          criterion,
          "NEEDS_REVIEW",
          "The IN operator requires an array of allowed values.",
          patientValue
        );
      }
  
      const result = criterion.value.some((allowedValue) =>
        valuesEqual(patientValue, allowedValue)
      );
  
      return buildResult(
        criterion,
        result ? "PASS" : "FAIL",
        result
          ? "The patient value is within the allowed set."
          : "The patient value is not within the allowed set.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // NOT_IN
    // ----------------------------------------------------------
  
    if (criterion.operator === "NOT_IN") {
      if (!Array.isArray(criterion.value)) {
        return buildResult(
          criterion,
          "NEEDS_REVIEW",
          "The NOT_IN operator requires an array of excluded values.",
          patientValue
        );
      }
  
      const found = criterion.value.some((excludedValue) =>
        valuesEqual(patientValue, excludedValue)
      );
  
      return buildResult(
        criterion,
        found ? "FAIL" : "PASS",
        found
          ? "The patient value is within the excluded set."
          : "The patient value is not within the excluded set.",
        patientValue
      );
    }
  
    // ----------------------------------------------------------
    // FALLBACK
    // ----------------------------------------------------------
  
    return buildResult(
      criterion,
      "NEEDS_REVIEW",
      "This criterion could not be safely evaluated by the deterministic rule engine.",
      patientValue
    );
  }
  
  // ============================================================
  // MATCH SCORE
  // ============================================================
  
  /**
   * IMPORTANT:
   *
   * This is a prioritization score, not a probability of eligibility.
   *
   * PASS         = +2
   * FAIL         = -5
   * UNKNOWN      = 0
   * NEEDS_REVIEW = 0
   *
   * A hard-exclusion FAIL strongly lowers ranking.
   */
  export function calculateMatchScore(
    results: CriterionEvaluation[],
    criteria?: StructuredCriterion[]
  ): MatchScoreSummary {
    let rawScore = 0;
  
    let pass = 0;
    let fail = 0;
    let unknown = 0;
    let needsReview = 0;
  
    let hasPotentialHardExclusion = false;
  
    for (const result of results) {
      switch (result.status) {
        case "PASS":
          rawScore += 2;
          pass += 1;
          break;
  
        case "FAIL":
          rawScore -= 5;
          fail += 1;
  
          if (result.hardExclusion) {
            hasPotentialHardExclusion = true;
          }
  
          break;
  
        case "UNKNOWN":
          unknown += 1;
          break;
  
        case "NEEDS_REVIEW":
          needsReview += 1;
          break;
      }
    }
  
    const totalCriteria = results.length;
    const evaluatedCriteria = pass + fail;
  
    const informationCompleteness =
      totalCriteria === 0
        ? 0
        : Math.round(
            (evaluatedCriteria / totalCriteria) * 100
          );
  
    let category: MatchScoreSummary["category"];
  
    if (
      totalCriteria === 0 ||
      evaluatedCriteria === 0
    ) {
      category = "INSUFFICIENT INFORMATION";
    } else if (hasPotentialHardExclusion) {
      category = "LOW POTENTIAL MATCH";
    } else if (fail > 0) {
      category =
        rawScore >= 0
          ? "MODERATE POTENTIAL MATCH"
          : "LOW POTENTIAL MATCH";
    } else if (rawScore >= 8) {
      category = "HIGH POTENTIAL MATCH";
    } else if (rawScore >= 4) {
      category = "MODERATE POTENTIAL MATCH";
    } else {
      category = "LOW POTENTIAL MATCH";
    }
  
    return {
      score: rawScore,
  
      category,
  
      counts: {
        pass,
        fail,
        unknown,
        needsReview,
      },
  
      totalCriteria,
      evaluatedCriteria,
      informationCompleteness,
  
      hasPotentialHardExclusion,
  
      // Compatibility fields
      matchedCriteria: pass,
      failedCriteria: fail,
      unknownCriteria: unknown,
      needsReviewCriteria: needsReview,
      hardExclusionTriggered:
        hasPotentialHardExclusion,
      rankingEligible:
        !hasPotentialHardExclusion,
    };
  }
  
  // ============================================================
  // SEMANTIC CRITERIA
  // ============================================================
  
  export function getCriteriaForLLM(
    results: CriterionEvaluation[],
    criteria: StructuredCriterion[]
  ): StructuredCriterion[] {
    const reviewIds = new Set(
      results
        .filter(
          (result) =>
            result.status === "NEEDS_REVIEW"
        )
        .map(
          (result) =>
            result.criterionId
        )
    );
  
    return criteria.filter(
      (criterion) =>
        criterion.operator === "SEMANTIC" ||
        reviewIds.has(criterion.id)
    );
  }
  
  // ============================================================
  // OPTIONAL MULTI-TRIAL RANKING
  // ============================================================
  
  export type EvaluatedTrial = {
    trialId: string;
    title?: string;
  
    criteria: StructuredCriterion[];
    results: CriterionEvaluation[];
  
    summary: MatchScoreSummary;
  };
  
  export function rankTrials(
    trials: EvaluatedTrial[]
  ): EvaluatedTrial[] {
    return [...trials].sort((a, b) => {
      if (
        a.summary.hasPotentialHardExclusion !==
        b.summary.hasPotentialHardExclusion
      ) {
        return a.summary.hasPotentialHardExclusion
          ? 1
          : -1;
      }
  
      if (
        a.summary.counts.fail !==
        b.summary.counts.fail
      ) {
        return (
          a.summary.counts.fail -
          b.summary.counts.fail
        );
      }
  
      if (
        a.summary.score !==
        b.summary.score
      ) {
        return (
          b.summary.score -
          a.summary.score
        );
      }
  
      if (
        a.summary.counts.pass !==
        b.summary.counts.pass
      ) {
        return (
          b.summary.counts.pass -
          a.summary.counts.pass
        );
      }
  
      return (
        b.summary.informationCompleteness -
        a.summary.informationCompleteness
      );
    });
  }
  
  // ============================================================
  // NESTED VALUE LOOKUP
  // ============================================================
  
  export function getNestedValue(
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
  
    const keys = path
      .split(".")
      .filter(Boolean);
  
    let current: unknown = object;
  
    for (const key of keys) {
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
  
      current = record[key];
    }
  
    return current;
  }
  
  // ============================================================
  // NUMERIC COMPARISON
  // ============================================================
  
  function compareNumbers(
    patientValue: unknown,
    requiredValue: unknown,
    operator: RuleOperator
  ): boolean | null {
    const patientNumber =
      toFiniteNumber(patientValue);
  
    const requiredNumber =
      toFiniteNumber(requiredValue);
  
    if (
      patientNumber === null ||
      requiredNumber === null
    ) {
      return null;
    }
  
    switch (operator) {
      case "GREATER_THAN":
        return patientNumber > requiredNumber;
  
      case "GREATER_THAN_OR_EQUAL":
        return patientNumber >= requiredNumber;
  
      case "LESS_THAN":
        return patientNumber < requiredNumber;
  
      case "LESS_THAN_OR_EQUAL":
        return patientNumber <= requiredNumber;
  
      default:
        return null;
    }
  }
  
  function toFiniteNumber(
    value: unknown
  ): number | null {
    if (
      typeof value === "number" &&
      Number.isFinite(value)
    ) {
      return value;
    }
  
    if (
      typeof value === "string" &&
      value.trim() !== ""
    ) {
      const numeric = Number(value);
  
      if (Number.isFinite(numeric)) {
        return numeric;
      }
    }
  
    return null;
  }
  
  // ============================================================
  // TEXT / ARRAY COMPARISON
  // ============================================================
  
  function valuesEqual(
    first: unknown,
    second: unknown
  ): boolean {
    const firstNumber =
      toFiniteNumber(first);
  
    const secondNumber =
      toFiniteNumber(second);
  
    if (
      firstNumber !== null &&
      secondNumber !== null
    ) {
      return firstNumber === secondNumber;
    }
  
    if (
      typeof first === "boolean" ||
      typeof second === "boolean"
    ) {
      return first === second;
    }
  
    return (
      normalizeText(first) ===
      normalizeText(second)
    );
  }
  
  function containsValue(
    patientValue: unknown,
    requiredValue: unknown
  ): boolean {
    if (Array.isArray(patientValue)) {
      return patientValue.some((item) =>
        containsValue(item, requiredValue)
      );
    }
  
    if (Array.isArray(requiredValue)) {
      return requiredValue.every((item) =>
        containsValue(patientValue, item)
      );
    }
  
    if (
      patientValue !== null &&
      typeof patientValue === "object"
    ) {
      return false;
    }
  
    const patientText =
      normalizeText(patientValue);
  
    const requiredText =
      normalizeText(requiredValue);
  
    if (
      !patientText ||
      !requiredText
    ) {
      return false;
    }
  
    return patientText.includes(requiredText);
  }
  
  function normalizeText(
    value: unknown
  ): string {
    if (
      value === null ||
      value === undefined
    ) {
      return "";
    }
  
    return String(value)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }
  
  // ============================================================
  // VALUE PRESENCE
  // ============================================================
  
  function valueExists(
    value: unknown
  ): boolean {
    if (
      value === null ||
      value === undefined
    ) {
      return false;
    }
  
    if (typeof value === "string") {
      return value.trim().length > 0;
    }
  
    if (Array.isArray(value)) {
      return value.length > 0;
    }
  
    return true;
  }
  
  // ============================================================
  // RESULT BUILDER
  // ============================================================
  
  function buildResult(
    criterion: StructuredCriterion,
    status: EvaluationStatus,
    reason: string,
    patientValue?: unknown
  ): CriterionEvaluation {
    return {
      criterionId: criterion.id,
  
      criterion: criterion.description,
      description: criterion.description,
  
      status,
  
      category: criterion.category,
  
      hardExclusion:
        criterion.hardExclusion,
  
      field: criterion.field,
  
      patientValue,
      patientEvidence: patientValue,
  
      requiredValue:
        criterion.value,
  
      unit:
        criterion.unit,
  
      reason,
  
      sourceText:
        criterion.sourceText,
  
      source:
        "RULE_ENGINE",
  
      confidence:
        status === "PASS" ||
        status === "FAIL" ||
        status === "UNKNOWN"
          ? "HIGH"
          : "MEDIUM",
    };
  }