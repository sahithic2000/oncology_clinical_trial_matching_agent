"use client";

import { useState } from "react";
import patientData from "../data/oncology-extension-only.json";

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

export default function Home() {
  const records = patientData as OncologyRecord[];

  const [showPatient, setShowPatient] = useState(false);
  const [currentPatientIndex, setCurrentPatientIndex] = useState(0);

  const [trials, setTrials] = useState<Trial[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  const record = records[currentPatientIndex];

  const patientName =
    record?.metadata?.patient_name ?? "Synthetic Oncology Patient";

  const gender =
    record?.patient_context?.patient?.gender ?? "Unknown";

  const birthDate =
    record?.patient_context?.patient?.birthDate ?? "Unknown";

  const conditions =
    record?.patient_context?.longitudinal_summary?.condition_labels ?? [];

  const medications =
    record?.patient_context?.longitudinal_summary?.medication_labels ?? [];

  const observations =
    record?.encounter_fhir?.related_resources?.Observation ?? [];

  const cancerType =
    conditions[0] ?? "Not documented";

  const biomarker =
    conditions.find(
      (item) =>
        item.toLowerCase().includes("egfr") ||
        item.toLowerCase().includes("kras") ||
        item.toLowerCase().includes("triple-negative")
    ) ?? "Not documented";

  const relevantCondition =
    conditions.length > 1
      ? conditions[conditions.length - 1]
      : "Not documented";

  const priorTherapy =
    medications.length > 0
      ? medications.join(", ")
      : "Not documented";

  const ecogObservation = observations.find(
    (item) =>
      item.code?.text?.toLowerCase() === "ecog performance status"
  );

  const ecog =
    ecogObservation?.valueInteger !== undefined
      ? `ECOG ${ecogObservation.valueInteger}`
      : "Not documented";

  const creatinine = getObservationValue(observations, "creatinine");
  const platelets = getObservationValue(observations, "platelets");
  const hemoglobin = getObservationValue(observations, "hemoglobin");

  async function findMatchingTrials() {
    try {
      setIsSearching(true);
      setSearchError("");
      setTrials([]);

      const response = await fetch("/api/search-trials", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          condition: cancerType,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error ?? "Unable to search ClinicalTrials.gov."
        );
      }

      setTrials(data.trials ?? []);
    } catch (error) {
      console.error(error);

      setSearchError(
        error instanceof Error
          ? error.message
          : "Something went wrong while searching for trials."
      );
    } finally {
      setIsSearching(false);
    }
  }

  function handlePatientChange(index: number) {
    setCurrentPatientIndex(index);

    // Clear previous patient's trial results.
    setTrials([]);
    setSearchError("");
  }

  return (
    <main className="min-h-screen bg-slate-50 px-6 py-12">
      <div className="mx-auto max-w-5xl">

        {/* Header */}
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
        </div>

        {/* Landing */}
        {!showPatient && (
          <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
            <h2 className="text-center text-2xl font-semibold text-slate-900">
              Find potential clinical trial matches for an oncology patient
            </h2>

            <p className="mt-3 text-center text-slate-600">
              OncoMatch analyzes one patient at a time, searches recruiting
              clinical trials, evaluates inclusion and exclusion criteria,
              and explains the evidence behind each potential match.
            </p>

            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() => setShowPatient(true)}
                className="rounded-xl bg-indigo-600 px-7 py-3 font-medium text-white transition-colors hover:bg-indigo-700"
              >
                Analyze Patient
              </button>
            </div>
          </div>
        )}

        {/* Patient Selection + Profile */}
        {showPatient && (
          <div className="mt-10 space-y-6">

            {/* Dropdown */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <label
                htmlFor="patient-select"
                className="block text-sm font-medium text-slate-700"
              >
                Select Patient
              </label>

              <select
                id="patient-select"
                value={currentPatientIndex}
                onChange={(event) =>
                  handlePatientChange(Number(event.target.value))
                }
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
              >
                {records.map((patient, index) => (
                  <option key={index} value={index}>
                    {patient.metadata.patient_name} —{" "}
                    {patient.metadata.visit_title}
                  </option>
                ))}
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
                    {patientName}
                  </h2>

                  <p className="mt-2 max-w-2xl text-slate-600">
                    {record.metadata.visit_title}
                  </p>
                </div>

                <div className="rounded-xl bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-700">
                  Patient {currentPatientIndex + 1} of {records.length}
                </div>
              </div>

              <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">

                <PatientField
                  label="Cancer / Stage"
                  value={cancerType}
                />

                <PatientField
                  label="Biomarker / Disease Feature"
                  value={biomarker}
                />

                <PatientField
                  label="Performance Status"
                  value={ecog}
                />

                <PatientField
                  label="Prior Therapy"
                  value={priorTherapy}
                />

                <PatientField
                  label="Relevant Clinical Feature"
                  value={relevantCondition}
                />

                <PatientField
                  label="Creatinine"
                  value={creatinine}
                />

                <PatientField
                  label="Platelets"
                  value={platelets}
                />

                <PatientField
                  label="Hemoglobin"
                  value={hemoglobin}
                />

                <PatientField
                  label="Sex / Birth Date"
                  value={`${capitalize(gender)} • ${birthDate}`}
                />

              </div>

              {record.note && (
                <div className="mt-8 rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <p className="text-sm font-medium text-slate-500">
                    Oncology Encounter Summary
                  </p>

                  <p className="mt-2 leading-7 text-slate-700">
                    {record.note}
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

                  <p className="mt-2 max-w-2xl text-slate-600">
                    Search ClinicalTrials.gov for trials relevant specifically
                    to {patientName}.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={findMatchingTrials}
                  disabled={isSearching}
                  className="shrink-0 rounded-xl bg-indigo-600 px-6 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSearching
                    ? "Searching ClinicalTrials.gov..."
                    : "Find Matching Trials"}
                </button>
              </div>
            </div>

            {/* Error */}
            {searchError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
                {searchError}
              </div>
            )}

            {/* Trial Results */}
            {trials.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">

                <div>
                  <p className="text-sm font-medium uppercase tracking-wide text-indigo-600">
                    ClinicalTrials.gov
                  </p>

                  <h3 className="mt-1 text-2xl font-semibold text-slate-900">
                    Potentially Relevant Trials
                  </h3>

                  <p className="mt-2 text-slate-600">
                    {trials.length} trials found for {patientName}.
                    Eligibility matching and ranking will be added next.
                  </p>
                </div>

                <div className="mt-6 space-y-4">

                  {trials.map((trial, index) => (
                    <div
                      key={trial.nctId}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-5"
                    >

                      <div className="flex items-start gap-4">

                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 font-semibold text-white">
                          {index + 1}
                        </div>

                        <div className="min-w-0">

                          <p className="text-sm font-medium text-indigo-600">
                            {trial.nctId}
                          </p>

                          <h4 className="mt-1 text-lg font-semibold text-slate-900">
                            {trial.title}
                          </h4>

                          <div className="mt-3 flex flex-wrap gap-2">

                            <TrialBadge>
                              {formatStatus(trial.status)}
                            </TrialBadge>

                            {trial.phases?.length > 0 && (
                              <TrialBadge>
                                {trial.phases.join(", ")}
                              </TrialBadge>
                            )}

                            <TrialBadge>
                              {formatStatus(trial.studyType)}
                            </TrialBadge>

                            {trial.minimumAge && (
                              <TrialBadge>
                                Minimum age: {trial.minimumAge}
                              </TrialBadge>
                            )}

                          </div>

                        </div>

                      </div>

                    </div>
                  ))}

                </div>
              </div>
            )}
          </div>
        )}

        <p className="mt-8 text-center text-sm text-slate-500">
          Research prototype only. This system performs clinical trial
          pre-screening and does not determine final eligibility.
          Final eligibility must be confirmed by the clinical trial study team.
        </p>

      </div>
    </main>
  );
}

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
        {label}
      </p>

      <p className="mt-2 font-semibold leading-6 text-slate-900">
        {value}
      </p>
    </div>
  );
}

function TrialBadge({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <span className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-sm text-slate-700">
      {children}
    </span>
  );
}

function getObservationValue(
  observations: Observation[],
  observationName: string
) {
  const observation = observations.find(
    (item) =>
      item.code?.text?.toLowerCase() ===
      observationName.toLowerCase()
  );

  if (observation?.valueInteger !== undefined) {
    return String(observation.valueInteger);
  }

  if (observation?.valueQuantity?.value !== undefined) {
    return `${observation.valueQuantity.value} ${
      observation.valueQuantity.unit ?? ""
    }`;
  }

  return "Not documented";
}

function capitalize(value: string) {
  if (!value) return value;

  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatStatus(value: string) {
  return value
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}