"use client";

import { useState } from "react";

import patientData from "../data/oncology-extension-only.json";

import {
  normalizePatient,
} from "@/lib/normalize-patient";

// ============================================================
// TYPES
// ============================================================

type Observation = {
  code?: {
    text?: string;
  };

  valueInteger?: number;

  valueQuantity?: {
    value?: number;
    unit?: string;
  };
};

type OncologyRecord = {
  metadata: {
    patient_name: string;
    visit_title: string;
    source: string;
    synthetic: boolean;
    expected_match_category?: string;
  };

  patient_context?: {
    patient?: {
      gender?: string;
      birthDate?: string;
    };

    longitudinal_summary?: {
      condition_labels?: string[];
      medication_labels?: string[];
    };
  };

  encounter_fhir?: {
    related_resources?: {
      Observation?: Observation[];
    };
  };

  note?: string;
};

type Trial = {
  nctId: string;
  title: string;
  status: string;
  phases: string[];
  studyType: string;

  eligibilityCriteria: string;

  minimumAge: string | null;
  maximumAge: string | null;
  sex: string | null;
};

type MatchResult = {
  criterionId: string;

  criterion: string;
  description: string;

  status:
    | "PASS"
    | "FAIL"
    | "UNKNOWN"
    | "NEEDS_REVIEW";

  category: string;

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

  confidence:
    | "HIGH"
    | "MEDIUM"
    | "LOW";
};

type RankedTrial = {
  rank: number;

  trialId: string;

  title: string;

  summary: {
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

    rankingEligible: boolean;
  };

  results: MatchResult[];
};

type MatchResponse = {
  patient: {
    patientId: string;
    patientName: string;
  };

  totalTrialsSubmitted: number;

  totalTrialsEvaluated: number;

  rankings: RankedTrial[];

  disclaimer: string;
};

// ============================================================
// PAGE
// ============================================================

export default function Home() {
  const records =
    patientData as OncologyRecord[];

  const [
    showPatient,
    setShowPatient,
  ] = useState(false);

  const [
    currentPatientIndex,
    setCurrentPatientIndex,
  ] = useState(0);

  const [
    candidateTrials,
    setCandidateTrials,
  ] = useState<Trial[]>([]);

  const [
    rankings,
    setRankings,
  ] = useState<RankedTrial[]>([]);

  const [
    isSearching,
    setIsSearching,
  ] = useState(false);

  const [
    searchStage,
    setSearchStage,
  ] = useState("");

  const [
    error,
    setError,
  ] = useState("");

  const [
    expandedTrialId,
    setExpandedTrialId,
  ] = useState<string | null>(
    null
  );

  const record =
    records[
      currentPatientIndex
    ];

  const patientName =
    record?.metadata
      ?.patient_name ??
    "Synthetic Oncology Patient";

  const gender =
    record?.patient_context
      ?.patient
      ?.gender ??
    "Unknown";

  const birthDate =
    record?.patient_context
      ?.patient
      ?.birthDate ??
    "Unknown";

  const conditions =
    record?.patient_context
      ?.longitudinal_summary
      ?.condition_labels ??
    [];

  const medications =
    record?.patient_context
      ?.longitudinal_summary
      ?.medication_labels ??
    [];

  const observations =
    record?.encounter_fhir
      ?.related_resources
      ?.Observation ??
    [];

  const cancerType =
    conditions[0] ??
    "Not documented";

  const biomarker =
    conditions.find(
      (item) =>
        item
          .toLowerCase()
          .includes(
            "egfr"
          ) ||
        item
          .toLowerCase()
          .includes(
            "kras"
          ) ||
        item
          .toLowerCase()
          .includes(
            "triple-negative"
          )
    ) ??
    "See molecular / pathology evidence";

  const relevantCondition =
    conditions.length > 1
      ? conditions[
          conditions.length - 1
        ]
      : "Not documented";

  const priorTherapy =
    medications.length > 0
      ? medications.join(", ")
      : "Not documented";

  const ecogObservation =
    observations.find(
      (item) =>
        item.code?.text
          ?.toLowerCase() ===
        "ecog performance status"
    );

  const ecog =
    ecogObservation
      ?.valueInteger !==
    undefined
      ? `ECOG ${ecogObservation.valueInteger}`
      : "Not documented";

  const creatinine =
    getObservationValue(
      observations,
      "creatinine"
    );

  const platelets =
    getObservationValue(
      observations,
      "platelets"
    );

  const hemoglobin =
    getObservationValue(
      observations,
      "hemoglobin"
    );

  // ==========================================================
  // PATIENT CHANGE
  // ==========================================================

  function handlePatientChange(
    index: number
  ) {
    setCurrentPatientIndex(
      index
    );

    setCandidateTrials([]);
    setRankings([]);
    setError("");
    setSearchStage("");
    setExpandedTrialId(null);
  }

  // ==========================================================
  // FULL MATCHING FLOW
  // ==========================================================

  async function findMatchingTrials() {
    try {
      setIsSearching(true);

      setError("");

      setCandidateTrials([]);

      setRankings([]);

      setExpandedTrialId(null);

      // ------------------------------------------------------
      // STEP 1
      // Search ClinicalTrials.gov
      // ------------------------------------------------------

      setSearchStage(
        "Searching ClinicalTrials.gov..."
      );

      const searchResponse =
        await fetch(
          "/api/search-trials",
          {
            method: "POST",

            headers: {
              "Content-Type":
                "application/json",
            },

            body: JSON.stringify({
              condition:
                cancerType,
            }),
          }
        );

      const searchData =
        await searchResponse.json();

      if (
        !searchResponse.ok
      ) {
        throw new Error(
          searchData.error ??
            "Unable to search ClinicalTrials.gov."
        );
      }

      const trials =
        (
          searchData.trials ??
          []
        ) as Trial[];

      if (
        trials.length === 0
      ) {
        throw new Error(
          "No candidate trials were returned from ClinicalTrials.gov."
        );
      }

      setCandidateTrials(
        trials
      );

      // ------------------------------------------------------
      // STEP 2
      // Normalize selected patient
      // ------------------------------------------------------

      setSearchStage(
        "Normalizing patient clinical data..."
      );

      const normalizedPatient =
        normalizePatient(
          record,
          `patient-${
            currentPatientIndex +
            1
          }`
        );

      // ------------------------------------------------------
      // STEP 3
      // Run full match orchestration
      // ------------------------------------------------------

      setSearchStage(
        "Evaluating eligibility criteria and ranking trials..."
      );

      const matchResponse =
        await fetch(
          "/api/match",
          {
            method: "POST",

            headers: {
              "Content-Type":
                "application/json",
            },

            body:
              JSON.stringify({
                patient:
                  normalizedPatient,

                trials:
                  trials.map(
                    (
                      trial
                    ) => ({
                      nctId:
                        trial.nctId,

                      title:
                        trial.title,

                      eligibilityCriteria:
                        trial
                          .eligibilityCriteria,
                    })
                  ),
              }),
          }
        );

      const matchData =
        (await matchResponse.json()) as
          | MatchResponse
          | {
              error?: string;
            };

      if (
        !matchResponse.ok
      ) {
        throw new Error(
          "error" in matchData &&
          matchData.error
            ? matchData.error
            : "Unable to evaluate trial matches."
        );
      }

      const result =
        matchData as MatchResponse;

      setRankings(
        result.rankings ??
          []
      );

      setSearchStage(
        "Matching complete"
      );
    } catch (
      caughtError
    ) {
      console.error(
        caughtError
      );

      setError(
        caughtError instanceof
          Error
          ? caughtError.message
          : "Something went wrong."
      );

      setSearchStage("");
    } finally {
      setIsSearching(
        false
      );
    }
  }

  // ==========================================================
  // UI
  // ==========================================================

  return (
    <main className="min-h-screen bg-slate-50 px-6 py-12">
      <div className="mx-auto max-w-6xl">

        {/* ==================================================
            HEADER
        ================================================== */}

        <div className="text-center">

          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-600 text-3xl text-white">
            🧬
          </div>

          <h1 className="text-5xl font-bold tracking-tight text-slate-900">
            OncoMatch
          </h1>

          <p className="mt-4 text-xl text-slate-600">
            AI-Powered Clinical Trial Pre-Screening
          </p>

          <p className="mx-auto mt-3 max-w-3xl text-sm leading-6 text-slate-500">
            Hybrid deterministic and AI-assisted matching that evaluates
            patient evidence against real clinical trial eligibility
            criteria.
          </p>

        </div>

        {/* ==================================================
            LANDING
        ================================================== */}

        {!showPatient && (
          <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">

            <h2 className="text-center text-2xl font-semibold text-slate-900">
              Find potential clinical trial matches for an oncology patient
            </h2>

            <p className="mx-auto mt-3 max-w-3xl text-center leading-7 text-slate-600">
              OncoMatch analyzes one patient at a time, searches
              ClinicalTrials.gov, evaluates inclusion and exclusion
              criteria, preserves uncertainty, and ranks potential matches
              with supporting evidence.
            </p>

            <div className="mt-8 flex justify-center">

              <button
                type="button"
                onClick={() =>
                  setShowPatient(
                    true
                  )
                }
                className="rounded-xl bg-indigo-600 px-7 py-3 font-medium text-white transition-colors hover:bg-indigo-700"
              >
                Analyze Patient
              </button>

            </div>

          </div>
        )}

        {/* ==================================================
            PATIENT SCREEN
        ================================================== */}

        {showPatient && (
          <div className="mt-10 space-y-6">

            {/* Patient Dropdown */}

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">

              <label
                htmlFor="patient-select"
                className="block text-sm font-medium text-slate-700"
              >
                Select Patient
              </label>

              <select
                id="patient-select"
                value={
                  currentPatientIndex
                }
                disabled={
                  isSearching
                }
                onChange={(
                  event
                ) =>
                  handlePatientChange(
                    Number(
                      event
                        .target
                        .value
                    )
                  )
                }
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 disabled:bg-slate-100"
              >

                {records.map(
                  (
                    patient,
                    index
                  ) => (
                    <option
                      key={
                        index
                      }
                      value={
                        index
                      }
                    >
                      {
                        patient
                          .metadata
                          .patient_name
                      }{" "}
                      —{" "}
                      {
                        patient
                          .metadata
                          .visit_title
                      }
                    </option>
                  )
                )}

              </select>

            </div>

            {/* Patient Profile */}

            <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">

              <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">

                <div>

                  <p className="text-sm font-medium uppercase tracking-wide text-indigo-600">
                    Synthetic Oncology Patient
                  </p>

                  <h2 className="mt-2 text-3xl font-bold text-slate-900">
                    {
                      patientName
                    }
                  </h2>

                  <p className="mt-2 max-w-3xl text-slate-600">
                    {
                      record
                        .metadata
                        .visit_title
                    }
                  </p>

                </div>

                <div className="rounded-xl bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-700">
                  Patient{" "}
                  {
                    currentPatientIndex +
                    1
                  }{" "}
                  of{" "}
                  {
                    records.length
                  }
                </div>

              </div>

              <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">

                <PatientField
                  label="Cancer / Stage"
                  value={
                    cancerType
                  }
                />

                <PatientField
                  label="Biomarker / Disease Feature"
                  value={
                    biomarker
                  }
                />

                <PatientField
                  label="Performance Status"
                  value={
                    ecog
                  }
                />

                <PatientField
                  label="Prior Therapy"
                  value={
                    priorTherapy
                  }
                />

                <PatientField
                  label="Relevant Clinical Feature"
                  value={
                    relevantCondition
                  }
                />

                <PatientField
                  label="Creatinine"
                  value={
                    creatinine
                  }
                />

                <PatientField
                  label="Platelets"
                  value={
                    platelets
                  }
                />

                <PatientField
                  label="Hemoglobin"
                  value={
                    hemoglobin
                  }
                />

                <PatientField
                  label="Sex / Birth Date"
                  value={`${capitalize(
                    gender
                  )} • ${birthDate}`}
                />

              </div>

              {record.note && (
                <div className="mt-8 rounded-xl border border-slate-200 bg-slate-50 p-5">

                  <p className="text-sm font-medium text-slate-500">
                    Oncology Encounter Summary
                  </p>

                  <p className="mt-2 leading-7 text-slate-700">
                    {
                      record.note
                    }
                  </p>

                </div>
              )}

            </div>

            {/* Search Action */}

            <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">

              <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">

                <div>

                  <h3 className="text-xl font-semibold text-slate-900">
                    Patient Profile Ready
                  </h3>

                  <p className="mt-2 max-w-3xl text-slate-600">
                    Search recruiting trials, evaluate eligibility criteria,
                    apply deterministic rules where possible, use AI for
                    nuanced criteria, and rank potential matches for{" "}
                    <strong>
                      {
                        patientName
                      }
                    </strong>
                    .
                  </p>

                </div>

                <button
                  type="button"
                  onClick={
                    findMatchingTrials
                  }
                  disabled={
                    isSearching
                  }
                  className="shrink-0 rounded-xl bg-indigo-600 px-6 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >

                  {isSearching
                    ? "Analyzing Trials..."
                    : "Find Matching Trials"}

                </button>

              </div>

              {searchStage && (
                <div className="mt-5 rounded-xl bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-700">
                  {isSearching
                    ? "⏳ "
                    : "✓ "}
                  {
                    searchStage
                  }
                </div>
              )}

            </div>

            {/* Error */}

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-5">

                <p className="font-semibold text-red-800">
                  Unable to complete matching
                </p>

                <p className="mt-1 text-red-700">
                  {
                    error
                  }
                </p>

              </div>
            )}

            {/* Candidate count */}

            {candidateTrials.length >
              0 &&
              rankings.length ===
                0 &&
              isSearching && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 text-slate-600 shadow-sm">

                  Found{" "}
                  <strong>
                    {
                      candidateTrials.length
                    }
                  </strong>{" "}
                  candidate trials.
                  Evaluating eligibility criteria now...

                </div>
              )}

            {/* ==================================================
                RANKED RESULTS
            ================================================== */}

            {rankings.length >
              0 && (
                <div className="space-y-6">

                  <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">

                    <p className="text-sm font-medium uppercase tracking-wide text-indigo-600">
                      Ranked Trial Matches
                    </p>

                    <h3 className="mt-1 text-2xl font-bold text-slate-900">
                      Potential matches for{" "}
                      {
                        patientName
                      }
                    </h3>

                    <p className="mt-2 max-w-3xl text-slate-600">
                      Rankings prioritize trials with stronger supported
                      matches, fewer failed criteria, fewer unresolved
                      requirements, and no known hard exclusion.
                    </p>

                    <div className="mt-5 flex flex-wrap gap-3 text-sm">

                      <SummaryBadge>
                        {
                          rankings.length
                        }{" "}
                        trials evaluated
                      </SummaryBadge>

                      <SummaryBadge>
                        Hybrid rule +
                        Claude evaluation
                      </SummaryBadge>

                      <SummaryBadge>
                        Evidence-grounded
                      </SummaryBadge>

                    </div>

                  </div>

                  {rankings.map(
                    (
                      trial
                    ) => (
                      <TrialResultCard
                        key={
                          trial.trialId
                        }
                        trial={
                          trial
                        }
                        expanded={
                          expandedTrialId ===
                          trial.trialId
                        }
                        onToggle={() =>
                          setExpandedTrialId(
                            expandedTrialId ===
                              trial.trialId
                              ? null
                              : trial.trialId
                          )
                        }
                      />
                    )
                  )}

                </div>
              )}

          </div>
        )}

        {/* ==================================================
            DISCLAIMER
        ================================================== */}

        <p className="mx-auto mt-10 max-w-4xl text-center text-sm leading-6 text-slate-500">
          Research prototype only. OncoMatch performs clinical-trial
          pre-screening and prioritization. A potential-match score is not
          a probability of eligibility and does not determine final
          enrollment. Final eligibility must be confirmed by the clinical
          trial study team.
        </p>

      </div>
    </main>
  );
}

// ============================================================
// TRIAL RESULT CARD
// ============================================================

function TrialResultCard({
  trial,
  expanded,
  onToggle,
}: {
  trial: RankedTrial;

  expanded: boolean;

  onToggle: () => void;
}) {
  const summary =
    trial.summary;

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">

      <div className="p-7">

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">

          <div className="flex gap-4">

            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white">
              {
                trial.rank
              }
            </div>

            <div>

              <p className="text-sm font-semibold text-indigo-600">
                {
                  trial.trialId
                }
              </p>

              <h4 className="mt-1 text-xl font-bold text-slate-900">
                {
                  trial.title
                }
              </h4>

              <div className="mt-4 flex flex-wrap gap-2">

                <MatchCategoryBadge
                  category={
                    summary.category
                  }
                />

                <ResultBadge
                  label="PASS"
                  value={
                    summary
                      .counts
                      .pass
                  }
                />

                <ResultBadge
                  label="FAIL"
                  value={
                    summary
                      .counts
                      .fail
                  }
                />

                <ResultBadge
                  label="UNKNOWN"
                  value={
                    summary
                      .counts
                      .unknown
                  }
                />

                <ResultBadge
                  label="REVIEW"
                  value={
                    summary
                      .counts
                      .needsReview
                  }
                />

              </div>

            </div>

          </div>

          <div className="min-w-[190px] rounded-xl bg-slate-50 p-4">

            <p className="text-sm text-slate-500">
              Prioritization score
            </p>

            <p className="mt-1 text-3xl font-bold text-slate-900">
              {
                summary.score
              }
            </p>

            <p className="mt-1 text-xs leading-5 text-slate-500">
              Ranking signal only — not eligibility probability.
            </p>

          </div>

        </div>

        <div className="mt-6 grid gap-3 md:grid-cols-3">

          <MetricBox
            label="Criteria evaluated"
            value={`${summary.evaluatedCriteria}/${summary.totalCriteria}`}
          />

          <MetricBox
            label="Information completeness"
            value={`${summary.informationCompleteness}%`}
          />

          <MetricBox
            label="Hard exclusion"
            value={
              summary.hasPotentialHardExclusion
                ? "Potential conflict"
                : "None identified"
            }
          />

        </div>

        <button
          type="button"
          onClick={
            onToggle
          }
          className="mt-6 rounded-xl border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          {expanded
            ? "Hide Evidence"
            : "View Eligibility Evidence"}
        </button>

      </div>

      {expanded && (
        <div className="border-t border-slate-200 bg-slate-50 p-7">

          <h5 className="text-lg font-semibold text-slate-900">
            Eligibility Evidence
          </h5>

          <p className="mt-1 text-sm text-slate-600">
            Each criterion shows whether it was evaluated by deterministic
            rules or semantic AI reasoning.
          </p>

          <div className="mt-5 space-y-4">

            {trial.results.map(
              (
                result
              ) => (
                <CriterionCard
                  key={
                    result.criterionId
                  }
                  result={
                    result
                  }
                />
              )
            )}

          </div>

        </div>
      )}

    </div>
  );
}

// ============================================================
// CRITERION CARD
// ============================================================

function CriterionCard({
  result,
}: {
  result: MatchResult;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">

      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">

        <div>

          <p className="font-semibold text-slate-900">
            {
              result.description
            }
          </p>

          <p className="mt-1 text-xs uppercase tracking-wide text-slate-500">
            {
              result.category
            }{" "}
            •{" "}
            {result.source ===
            "LLM"
              ? "AI semantic review"
              : "Deterministic rule"}
          </p>

        </div>

        <StatusBadge
          status={
            result.status
          }
        />

      </div>

      <p className="mt-4 leading-6 text-slate-700">
        {
          result.reason
        }
      </p>

      {result.patientEvidence !==
        undefined && (
        <div className="mt-4 rounded-lg bg-slate-50 p-4">

          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Patient Evidence
          </p>

          <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-6 text-slate-700">
            {
              formatEvidence(
                result
                  .patientEvidence
              )
            }
          </pre>

        </div>
      )}

      {result.sourceText && (
        <div className="mt-4">

          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Trial Criterion
          </p>

          <p className="mt-1 text-sm leading-6 text-slate-600">
            {
              result.sourceText
            }
          </p>

        </div>
      )}

    </div>
  );
}

// ============================================================
// SMALL UI COMPONENTS
// ============================================================

function PatientField({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">

      <p className="text-sm font-medium text-slate-500">
        {
          label
        }
      </p>

      <p className="mt-2 font-semibold leading-6 text-slate-900">
        {
          value
        }
      </p>

    </div>
  );
}

function SummaryBadge({
  children,
}: {
  children:
    React.ReactNode;
}) {
  return (
    <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
      {
        children
      }
    </span>
  );
}

function ResultBadge({
  label,
  value,
}: {
  label: string;

  value: number;
}) {
  return (
    <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-sm text-slate-700">
      {label}:{" "}
      <strong>
        {
          value
        }
      </strong>
    </span>
  );
}

function MatchCategoryBadge({
  category,
}: {
  category:
    RankedTrial["summary"]["category"];
}) {
  let classes =
    "bg-slate-100 text-slate-700";

  if (
    category ===
    "HIGH POTENTIAL MATCH"
  ) {
    classes =
      "bg-emerald-100 text-emerald-800";
  }

  if (
    category ===
    "MODERATE POTENTIAL MATCH"
  ) {
    classes =
      "bg-amber-100 text-amber-800";
  }

  if (
    category ===
    "LOW POTENTIAL MATCH"
  ) {
    classes =
      "bg-red-100 text-red-800";
  }

  return (
    <span
      className={`rounded-lg px-3 py-1 text-sm font-semibold ${classes}`}
    >
      {
        category
      }
    </span>
  );
}

function StatusBadge({
  status,
}: {
  status:
    MatchResult["status"];
}) {
  let classes =
    "bg-slate-100 text-slate-700";

  if (
    status === "PASS"
  ) {
    classes =
      "bg-emerald-100 text-emerald-800";
  }

  if (
    status === "FAIL"
  ) {
    classes =
      "bg-red-100 text-red-800";
  }

  if (
    status ===
    "NEEDS_REVIEW"
  ) {
    classes =
      "bg-amber-100 text-amber-800";
  }

  if (
    status ===
    "UNKNOWN"
  ) {
    classes =
      "bg-slate-200 text-slate-700";
  }

  return (
    <span
      className={`shrink-0 rounded-lg px-3 py-1 text-sm font-semibold ${classes}`}
    >
      {
        status.replaceAll(
          "_",
          " "
        )
      }
    </span>
  );
}

function MetricBox({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">

      <p className="text-sm text-slate-500">
        {
          label
        }
      </p>

      <p className="mt-1 font-semibold text-slate-900">
        {
          value
        }
      </p>

    </div>
  );
}

// ============================================================
// HELPERS
// ============================================================

function getObservationValue(
  observations:
    Observation[],
  observationName:
    string
) {
  const observation =
    observations.find(
      (item) =>
        item.code?.text
          ?.toLowerCase() ===
        observationName.toLowerCase()
    );

  if (
    observation
      ?.valueInteger !==
    undefined
  ) {
    return String(
      observation
        .valueInteger
    );
  }

  if (
    observation
      ?.valueQuantity
      ?.value !==
    undefined
  ) {
    return `${
      observation
        .valueQuantity
        .value
    } ${
      observation
        .valueQuantity
        .unit ??
      ""
    }`;
  }

  return "Not documented";
}

function capitalize(
  value: string
) {
  if (!value) {
    return value;
  }

  return (
    value
      .charAt(0)
      .toUpperCase() +
    value.slice(1)
  );
}

function formatEvidence(
  evidence: unknown
): string {
  if (
    evidence === null ||
    evidence === undefined
  ) {
    return "No evidence available";
  }

  if (
    typeof evidence ===
    "string"
  ) {
    return evidence;
  }

  if (
    typeof evidence ===
      "number" ||
    typeof evidence ===
      "boolean"
  ) {
    return String(
      evidence
    );
  }

  try {
    return JSON.stringify(
      evidence,
      null,
      2
    );
  } catch {
    return String(
      evidence
    );
  }
}