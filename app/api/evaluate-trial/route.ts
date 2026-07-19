import { NextRequest, NextResponse } from "next/server";

import {
  calculateMatchScore,
  evaluateTrialCriteria,
  getCriteriaForLLM,
  type NormalizedPatient,
  type StructuredCriterion,
} from "@/lib/rules";

type EvaluateTrialRequest = {
  patient: NormalizedPatient;

  trial: {
    trialId: string;
    title?: string;
    eligibilityCriteria: string;
  };
};

export async function POST(request: NextRequest) {
  try {
    const body =
      (await request.json()) as EvaluateTrialRequest;

    // -------------------------------------------------------
    // Validate patient
    // -------------------------------------------------------

    if (!body.patient) {
      return NextResponse.json(
        {
          error: "Patient is required.",
        },
        {
          status: 400,
        }
      );
    }

    if (!body.patient.facts) {
      return NextResponse.json(
        {
          error:
            "Patient must be normalized before evaluation.",
        },
        {
          status: 400,
        }
      );
    }

    // -------------------------------------------------------
    // Validate trial
    // -------------------------------------------------------

    if (!body.trial) {
      return NextResponse.json(
        {
          error: "Trial is required.",
        },
        {
          status: 400,
        }
      );
    }

    if (!body.trial.eligibilityCriteria?.trim()) {
      return NextResponse.json(
        {
          error:
            "Trial eligibility criteria are required.",
        },
        {
          status: 400,
        }
      );
    }

    // -------------------------------------------------------
    // STEP 1:
    // Convert free-text trial criteria into structured rules.
    //
    // We call our existing /api/parse-criteria route.
    // -------------------------------------------------------

    const baseUrl =
      request.nextUrl.origin;

    const parseResponse =
      await fetch(
        `${baseUrl}/api/parse-criteria`,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            trialId:
              body.trial.trialId,

            eligibilityCriteria:
              body.trial
                .eligibilityCriteria,
          }),
        }
      );

    if (!parseResponse.ok) {
      const parseError =
        await parseResponse
          .json()
          .catch(() => null);

      return NextResponse.json(
        {
          error:
            "Unable to parse trial eligibility criteria.",

          details:
            parseError,
        },
        {
          status: 500,
        }
      );
    }

    const parsedData =
      (await parseResponse.json()) as {
        criteria:
          StructuredCriterion[];

        totalCriteria:
          number;
      };

    const criteria =
      parsedData.criteria ?? [];

    // -------------------------------------------------------
    // STEP 2:
    // Run deterministic rule engine.
    //
    // Examples:
    //
    // age >= 18
    // ECOG <= 1
    // platelets >= 100000
    //
    // Complex criteria return NEEDS_REVIEW.
    // -------------------------------------------------------

    const ruleResults =
      evaluateTrialCriteria(
        body.patient,
        criteria
      );

    // -------------------------------------------------------
    // STEP 3:
    // Identify criteria requiring semantic reasoning.
    //
    // We are NOT evaluating them with Claude yet in this
    // first orchestrator milestone.
    //
    // They remain NEEDS_REVIEW.
    // -------------------------------------------------------

    const semanticCriteria =
      getCriteriaForLLM(
        ruleResults,
        criteria
      );

    // -------------------------------------------------------
    // STEP 4:
    // Calculate preliminary match score.
    //
    // UNKNOWN and NEEDS_REVIEW do not artificially improve
    // the score.
    // -------------------------------------------------------

    const summary =
      calculateMatchScore(
        ruleResults,
        criteria
      );

    // -------------------------------------------------------
    // STEP 5:
    // Return explainable evaluation.
    // -------------------------------------------------------

    return NextResponse.json({
      patient: {
        patientId:
          body.patient.patientId,

        patientName:
          body.patient.patientName,
      },

      trial: {
        trialId:
          body.trial.trialId,

        title:
          body.trial.title ??
          "Clinical Trial",
      },

      summary,

      criteria: ruleResults,

      semanticReview: {
        required:
          semanticCriteria.length > 0,

        count:
          semanticCriteria.length,

        criteria:
          semanticCriteria,
      },

      metadata: {
        totalCriteria:
          criteria.length,

        deterministicResults:
          ruleResults.length,

        semanticCriteria:
          semanticCriteria.length,

        evaluationStage:
          "DETERMINISTIC_PRE_SCREEN",
      },

      disclaimer:
        "Research pre-screening only. This result does not determine final clinical trial eligibility. Final eligibility must be confirmed by the study team.",
    });
  } catch (error) {
    console.error(
      "Trial evaluation error:",
      error
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to evaluate trial.",
      },
      {
        status: 500,
      }
    );
  }
}