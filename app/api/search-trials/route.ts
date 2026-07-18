import { NextRequest, NextResponse } from "next/server";

type SearchRequest = {
  condition: string;
};

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as SearchRequest;

    if (!body.condition) {
      return NextResponse.json(
        { error: "Condition is required." },
        { status: 400 }
      );
    }

    const query = encodeURIComponent(body.condition);

    const url =
      `https://clinicaltrials.gov/api/v2/studies` +
      `?query.cond=${query}` +
      `&filter.overallStatus=RECRUITING|NOT_YET_RECRUITING|ENROLLING_BY_INVITATION|ACTIVE_NOT_RECRUITING` +
      `&pageSize=5` +
      `&format=json`;

    const response = await fetch(url, {
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(
        `ClinicalTrials.gov returned ${response.status}`
      );
    }

    const data = await response.json();

    const trials = (data.studies ?? []).map(
      (study: Record<string, any>) => {
        const protocol = study.protocolSection ?? {};

        return {
          nctId:
            protocol.identificationModule?.nctId ?? "Unknown",

          title:
            protocol.identificationModule?.briefTitle ??
            "Untitled trial",

          status:
            protocol.statusModule?.overallStatus ?? "Unknown",

          phases:
            protocol.designModule?.phases ?? [],

          studyType:
            protocol.designModule?.studyType ?? "Unknown",

          eligibilityCriteria:
            protocol.eligibilityModule?.eligibilityCriteria ??
            "Eligibility criteria not available.",

          minimumAge:
            protocol.eligibilityModule?.minimumAge ?? null,

          maximumAge:
            protocol.eligibilityModule?.maximumAge ?? null,

          sex:
            protocol.eligibilityModule?.sex ?? null,
        };
      }
    );

    return NextResponse.json({
      trials,
    });
  } catch (error) {
    console.error("Trial search error:", error);

    return NextResponse.json(
      {
        error: "Unable to search ClinicalTrials.gov.",
      },
      {
        status: 500,
      }
    );
  }
}