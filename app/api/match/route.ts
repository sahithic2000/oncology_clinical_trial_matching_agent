import { NextRequest, NextResponse } from "next/server";

import {
  calculateMatchScore,
  evaluateTrialCriteria,
  getCriteriaForLLM,
  rankTrials,
  type CriterionEvaluation,
  type EvaluatedTrial,
  type NormalizedPatient,
  type StructuredCriterion,
} from "@/lib/rules";

// ============================================================
// CONFIG
// ============================================================

/**
 * Hackathon demo optimization:
 *
 * Evaluate only the first 3 candidate trials.
 *
 * ClinicalTrials.gov search may return more,
 * but evaluating 3 keeps the live demo faster and more reliable.
 */
const MAX_TRIALS_TO_EVALUATE = 3;

// ============================================================
// TYPES
// ============================================================

type TrialInput = {
  nctId: string;
  title: string;
  eligibilityCriteria: string;
};

type MatchRequest = {
  patient: NormalizedPatient;
  trials: TrialInput[];
};

type ParseCriteriaResponse = {
  criteria: StructuredCriterion[];
  totalCriteria: number;
  truncatedToMaximum?: boolean;
};

type SemanticResult = {
  criterionId: string;

  description: string;

  status:
    | "PASS"
    | "FAIL"
    | "UNKNOWN"
    | "NEEDS_REVIEW";

  reason: string;

  patientEvidence?: unknown;

  sourceText: string;

  hardExclusion: boolean;

  confidence:
    | "HIGH"
    | "MEDIUM"
    | "LOW";

  source: "LLM";
};

type SemanticResponse = {
  results: SemanticResult[];
  totalResults: number;
};

type TrialEvaluationSuccess = {
  success: true;
  trial: EvaluatedTrial;
};

type TrialEvaluationFailure = {
  success: false;
  trialId: string;
  title: string;
  error: string;
};

type TrialEvaluationOutcome =
  | TrialEvaluationSuccess
  | TrialEvaluationFailure;

// ============================================================
// POST
// ============================================================

export async function POST(
  request: NextRequest
) {
  try {
    const body =
      (await request.json()) as MatchRequest;

    // --------------------------------------------------------
    // Validate patient
    // --------------------------------------------------------

    if (!body.patient?.facts) {
      return NextResponse.json(
        {
          error:
            "A normalized patient is required.",
        },
        {
          status: 400,
        }
      );
    }

    // --------------------------------------------------------
    // Validate trials
    // --------------------------------------------------------

    if (
      !Array.isArray(
        body.trials
      ) ||
      body.trials.length ===
        0
    ) {
      return NextResponse.json(
        {
          error:
            "At least one trial is required.",
        },
        {
          status: 400,
        }
      );
    }

    const baseUrl =
      request.nextUrl.origin;

    /**
     * Limit the number of trials for the live demo.
     *
     * Search may return 5,
     * but only the first 3 are fully evaluated.
     */
    const selectedTrials =
      body.trials.slice(
        0,
        MAX_TRIALS_TO_EVALUATE
      );

    // ========================================================
    // PARALLEL TRIAL EVALUATION
    // ========================================================

    /**
     * OLD:
     *
     * Trial 1 -> finish
     * Trial 2 -> finish
     * Trial 3 -> finish
     *
     *
     * NEW:
     *
     * Trial 1 ─┐
     * Trial 2 ─┼── run concurrently
     * Trial 3 ─┘
     *
     * Wait for all three.
     */
    const outcomes =
      await Promise.all(
        selectedTrials.map(
          (trial) =>
            evaluateSingleTrial({
              trial,

              patient:
                body.patient,

              baseUrl,
            })
        )
      );

    // ========================================================
    // SPLIT SUCCESSES AND FAILURES
    // ========================================================

    const successfulTrials =
      outcomes
        .filter(
          (
            outcome
          ): outcome is TrialEvaluationSuccess =>
            outcome.success
        )
        .map(
          (outcome) =>
            outcome.trial
        );

    const failedTrials =
      outcomes
        .filter(
          (
            outcome
          ): outcome is TrialEvaluationFailure =>
            !outcome.success
        )
        .map(
          (outcome) => ({
            trialId:
              outcome.trialId,

            title:
              outcome.title,

            error:
              outcome.error,
          })
        );

    // ========================================================
    // RANK SUCCESSFUL TRIALS
    // ========================================================

    const ranked =
      rankTrials(
        successfulTrials
      );

    // ========================================================
    // RESPONSE
    // ========================================================

    return NextResponse.json({
      patient: {
        patientId:
          body.patient
            .patientId,

        patientName:
          body.patient
            .patientName,
      },

      totalTrialsSubmitted:
        body.trials.length,

      totalTrialsSelectedForEvaluation:
        selectedTrials.length,

      totalTrialsEvaluated:
        ranked.length,

      totalTrialsFailed:
        failedTrials.length,

      rankings:
        ranked.map(
          (
            trial,
            index
          ) => ({
            rank:
              index + 1,

            trialId:
              trial.trialId,

            title:
              trial.title,

            summary:
              trial.summary,

            results:
              trial.results,

            criteria:
              trial.criteria,
          })
        ),

      failedTrials,

      metadata: {
        processingMode:
          "PARALLEL",

        maximumTrialsEvaluated:
          MAX_TRIALS_TO_EVALUATE,
      },

      disclaimer:
        "Research pre-screening only. Potential-match ranking is not a probability of eligibility and does not determine final clinical trial eligibility. Final eligibility must be confirmed by the study team.",
    });
  } catch (error) {
    console.error(
      "Match orchestration error:",
      error
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to match patient to trials.",
      },
      {
        status: 500,
      }
    );
  }
}

// ============================================================
// EVALUATE ONE TRIAL
// ============================================================

async function evaluateSingleTrial({
  trial,
  patient,
  baseUrl,
}: {
  trial: TrialInput;

  patient: NormalizedPatient;

  baseUrl: string;
}): Promise<TrialEvaluationOutcome> {
  try {
    // --------------------------------------------------------
    // Validate trial eligibility text
    // --------------------------------------------------------

    if (
      !trial
        .eligibilityCriteria
        ?.trim()
    ) {
      return {
        success:
          false,

        trialId:
          trial.nctId,

        title:
          trial.title,

        error:
          "Trial does not contain eligibility criteria.",
      };
    }

    // ========================================================
    // STEP 1
    // PARSE ELIGIBILITY CRITERIA
    // ========================================================

    const parseResponse =
      await fetch(
        `${baseUrl}/api/parse-criteria`,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body:
            JSON.stringify({
              trialId:
                trial.nctId,

              eligibilityCriteria:
                trial
                  .eligibilityCriteria,
            }),
        }
      );

    if (!parseResponse.ok) {
      const errorBody =
        await parseResponse
          .json()
          .catch(
            () =>
              null
          );

      console.error(
        `Unable to parse trial ${trial.nctId}`,
        errorBody
      );

      return {
        success:
          false,

        trialId:
          trial.nctId,

        title:
          trial.title,

        error:
          getErrorMessage(
            errorBody,
            "Unable to parse trial eligibility criteria."
          ),
      };
    }

    const parsed =
      (await parseResponse.json()) as ParseCriteriaResponse;

    const criteria =
      parsed.criteria ??
      [];

    if (
      criteria.length ===
      0
    ) {
      return {
        success:
          false,

        trialId:
          trial.nctId,

        title:
          trial.title,

        error:
          "No meaningful eligibility criteria could be extracted.",
      };
    }

    // ========================================================
    // STEP 2
    // DETERMINISTIC RULE ENGINE
    // ========================================================

    const deterministicResults =
      evaluateTrialCriteria(
        patient,
        criteria
      );

    // ========================================================
    // STEP 3
    // FIND SEMANTIC CRITERIA
    // ========================================================

    const semanticCriteria =
      getCriteriaForLLM(
        deterministicResults,
        criteria
      );

    let semanticResults:
      SemanticResult[] =
      [];

    // ========================================================
    // STEP 4
    // SEMANTIC AI EVALUATION
    // ========================================================

    if (
      semanticCriteria.length >
      0
    ) {
      const semanticResponse =
        await fetch(
          `${baseUrl}/api/evaluate-semantic`,
          {
            method:
              "POST",

            headers: {
              "Content-Type":
                "application/json",
            },

            body:
              JSON.stringify({
                patient,

                criteria:
                  semanticCriteria,
              }),
          }
        );

      if (
        semanticResponse.ok
      ) {
        const semanticData =
          (await semanticResponse.json()) as SemanticResponse;

        semanticResults =
          semanticData.results ??
          [];
      } else {
        /**
         * Important:
         *
         * If semantic evaluation fails,
         * do NOT fail the entire trial.
         *
         * Keep those criteria as NEEDS_REVIEW.
         */
        const semanticError =
          await semanticResponse
            .json()
            .catch(
              () =>
                null
            );

        console.error(
          `Semantic evaluation failed for ${trial.nctId}`,
          semanticError
        );
      }
    }

    // ========================================================
    // STEP 5
    // MERGE RULE + AI RESULTS
    // ========================================================

    const finalResults =
      mergeResults(
        deterministicResults,
        semanticResults
      );

    // ========================================================
    // STEP 6
    // FINAL SCORE
    // ========================================================

    const summary =
      calculateMatchScore(
        finalResults,
        criteria
      );

    return {
      success:
        true,

      trial: {
        trialId:
          trial.nctId,

        title:
          trial.title,

        criteria,

        results:
          finalResults,

        summary,
      },
    };
  } catch (error) {
    console.error(
      `Error evaluating trial ${trial.nctId}:`,
      error
    );

    return {
      success:
        false,

      trialId:
        trial.nctId,

      title:
        trial.title,

      error:
        error instanceof
          Error
          ? error.message
          : "Unexpected trial evaluation error.",
    };
  }
}

// ============================================================
// MERGE DETERMINISTIC + SEMANTIC RESULTS
// ============================================================

function mergeResults(
  deterministicResults:
    CriterionEvaluation[],

  semanticResults:
    SemanticResult[]
): CriterionEvaluation[] {
  const semanticMap =
    new Map(
      semanticResults.map(
        (result) => [
          result.criterionId,
          result,
        ]
      )
    );

  return deterministicResults.map(
    (
      deterministic
    ) => {
      const semantic =
        semanticMap.get(
          deterministic
            .criterionId
        );

      /**
       * No semantic result:
       *
       * Keep the deterministic result unchanged.
       *
       * This is especially important if the semantic API
       * failed; NEEDS_REVIEW remains visible instead of
       * incorrectly becoming PASS or FAIL.
       */
      if (!semantic) {
        return deterministic;
      }

      return {
        ...deterministic,

        status:
          semantic.status,

        reason:
          semantic.reason,

        patientValue:
          semantic
            .patientEvidence,

        patientEvidence:
          semantic
            .patientEvidence,

        source:
          "LLM" as const,

        confidence:
          semantic
            .confidence,
      };
    }
  );
}

// ============================================================
// ERROR HELPER
// ============================================================

function getErrorMessage(
  value: unknown,
  fallback: string
): string {
  if (
    value &&
    typeof value ===
      "object" &&
    "error" in value
  ) {
    const error =
      (
        value as {
          error?: unknown;
        }
      ).error;

    if (
      typeof error ===
      "string"
    ) {
      return error;
    }
  }

  return fallback;
}