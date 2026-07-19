import type { NormalizedPatient } from "@/lib/rules";

type Coding = {
  system?: string;
  code?: string;
  display?: string;
};

type CodeableConcept = {
  text?: string;
  coding?: Coding[];
};

type Observation = {
  code?: CodeableConcept;

  valueInteger?: number;
  valueString?: string;
  valueBoolean?: boolean;

  valueQuantity?: {
    value?: number;
    unit?: string;
    code?: string;
  };
};

type Condition = {
  code?: CodeableConcept;
};

type MedicationRequest = {
  medicationCodeableConcept?: CodeableConcept;

  status?: string;

  note?: Array<{
    text?: string;
  }>;
};

type DiagnosticReport = {
  code?: CodeableConcept;

  conclusion?: string;

  status?: string;
};

type Procedure = {
  code?: CodeableConcept;

  status?: string;

  performedDateTime?: string;
};

type OncologyRecord = {
  metadata?: {
    patient_name?: string;
    visit_title?: string;
    source?: string;
    synthetic?: boolean;
  };

  patient_context?: {
    patient?: {
      resourceType?: string;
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
      Condition?: Condition[];
      MedicationRequest?: MedicationRequest[];
      DiagnosticReport?: DiagnosticReport[];
      Procedure?: Procedure[];
    };
  };

  transcript?: string;
  note?: string;
  after_visit_summary?: string;
};

/**
 * Generic patient normalizer.
 *
 * Goal:
 * Convert any patient record following this general Abridge/FHIR-style
 * structure into a stable NormalizedPatient model that downstream
 * matching logic can use.
 *
 * Important:
 * This function is intentionally not patient-specific.
 *
 * Adding a new patient should not require changes here as long as
 * the incoming record follows the same general schema.
 */
export function normalizePatient(
  record: OncologyRecord,
  patientId?: string
): NormalizedPatient {
  const patient =
    record.patient_context?.patient;

  const summary =
    record.patient_context?.longitudinal_summary;

  const resources =
    record.encounter_fhir?.related_resources ?? {};

  const observations =
    resources.Observation ?? [];

  const conditionsFromFHIR =
    (resources.Condition ?? [])
      .map((item) => getConceptText(item.code))
      .filter(isNonEmptyString);

  const summaryConditions =
    summary?.condition_labels ?? [];

  const conditions = unique([
    ...summaryConditions,
    ...conditionsFromFHIR,
  ]);

  const medicationsFromFHIR =
    (resources.MedicationRequest ?? [])
      .map((item) => {
        const medication =
          getConceptText(
            item.medicationCodeableConcept
          );

        if (!medication) {
          return null;
        }

        const notes =
          item.note
            ?.map((entry) => entry.text)
            .filter(isNonEmptyString) ?? [];

        if (notes.length === 0) {
          return medication;
        }

        return `${medication} — ${notes.join(" ")}`;
      })
      .filter(isNonEmptyString);

  const summaryMedications =
    summary?.medication_labels ?? [];

  const priorTherapies = unique([
    ...summaryMedications,
    ...medicationsFromFHIR,
  ]);

  const diagnosticReports =
    (resources.DiagnosticReport ?? [])
      .map((report) => {
        const name =
          getConceptText(report.code);

        const conclusion =
          report.conclusion?.trim();

        if (!name && !conclusion) {
          return null;
        }

        return {
          name:
            name ?? "Diagnostic report",
          conclusion:
            conclusion ?? null,
          status:
            report.status ?? null,
        };
      })
      .filter(
        (
          item
        ): item is {
          name: string;
          conclusion: string | null;
          status: string | null;
        } => item !== null
      );

  const procedures =
    (resources.Procedure ?? [])
      .map((procedure) => {
        const name =
          getConceptText(procedure.code);

        if (!name) {
          return null;
        }

        return {
          name,
          status:
            procedure.status ?? null,
          performedDateTime:
            procedure.performedDateTime ?? null,
        };
      })
      .filter(
        (
          item
        ): item is {
          name: string;
          status: string | null;
          performedDateTime: string | null;
        } => item !== null
      );

  /**
   * Normalize ALL observations dynamically.
   *
   * Example:
   *
   * "Platelets" -> observations.platelets
   * "Hemoglobin" -> observations.hemoglobin
   * "ANC" -> observations.anc
   * "LVEF" -> observations.lvef
   *
   * We do not need to add special code for every possible lab.
   */
  const normalizedObservations =
    normalizeObservations(observations);

  /**
   * Pull a few commonly useful values into top-level aliases.
   *
   * These aliases are conveniences only.
   *
   * The full dynamic observation map remains available under
   * facts.observations and facts.labs.
   */
  const age =
    calculateAge(patient?.birthDate);

  const ecog =
    findObservationValue(
      normalizedObservations,
      [
        "ecog performance status",
        "ecog",
      ]
    );

  const cancerType =
    inferPrimaryCancerType(conditions);

  const stage =
    inferStage(conditions);

  /**
   * Biomarkers are not inferred from a hardcoded list.
   *
   * Instead we retain molecular/pathology text so the criteria
   * extraction or semantic layer can reason over whatever markers
   * are present now or in future patients.
   */
  const molecularEvidence =
    diagnosticReports
      .filter((report) => {
        const text =
          `${report.name} ${
            report.conclusion ?? ""
          }`.toLowerCase();

        return (
          text.includes("molecular") ||
          text.includes("pathology") ||
          text.includes("genetic") ||
          text.includes("mutation") ||
          text.includes("biomarker")
        );
      })
      .map((report) => ({
        reportName: report.name,
        conclusion:
          report.conclusion,
      }));

  return {
    patientId:
      patientId ??
      slugify(
        record.metadata?.patient_name ??
          "synthetic-patient"
      ),

    patientName:
      record.metadata?.patient_name ??
      "Synthetic Patient",

    facts: {
      // Demographics
      age,

      sex:
        patient?.gender ?? null,

      birthDate:
        patient?.birthDate ?? null,

      // General oncology facts
      cancerType,

      stage,

      diagnoses:
        conditions,

      conditions,

      priorTherapies,

      ecog,

      /**
       * Dynamic observation maps.
       *
       * Both keys reference the same normalized data so future criteria
       * can use either:
       *
       * observations.platelets
       * labs.platelets
       *
       * without adding new code.
       */
      observations:
        normalizedObservations,

      labs:
        normalizedObservations,

      molecularEvidence,

      diagnosticReports,

      procedures,

      clinicalText: {
        visitTitle:
          record.metadata?.visit_title ??
          null,

        transcript:
          record.transcript ??
          null,

        note:
          record.note ??
          null,

        afterVisitSummary:
          record.after_visit_summary ??
          null,
      },
    },

    sourceEvidence: {
      demographics:
        record.patient_context?.patient ??
        null,

      conditions,

      medications:
        priorTherapies,

      observations,

      normalizedObservations,

      diagnosticReports,

      procedures,

      transcript:
        record.transcript ?? null,

      note:
        record.note ?? null,

      afterVisitSummary:
        record.after_visit_summary ??
        null,

      source:
        record.metadata?.source ??
        null,

      synthetic:
        record.metadata?.synthetic ??
        null,
    },
  };
}

/**
 * Convert every FHIR-style Observation into a normalized key/value map.
 *
 * Example input:
 *
 * {
 *   code.text: "Platelets",
 *   valueQuantity.value: 182,
 *   valueQuantity.unit: "10*3/uL"
 * }
 *
 * Output:
 *
 * {
 *   platelets: {
 *     value: 182,
 *     unit: "10*3/uL",
 *     originalLabel: "Platelets"
 *   }
 * }
 */
function normalizeObservations(
  observations: Observation[]
): Record<
  string,
  {
    value:
      | number
      | string
      | boolean
      | null;

    unit?: string | null;

    originalLabel: string;
  }
> {
  const result: Record<
    string,
    {
      value:
        | number
        | string
        | boolean
        | null;

      unit?: string | null;

      originalLabel: string;
    }
  > = {};

  for (const observation of observations) {
    const label =
      getConceptText(observation.code);

    if (!label) {
      continue;
    }

    const key =
      normalizeKey(label);

    let value:
      | number
      | string
      | boolean
      | null = null;

    let unit:
      | string
      | null = null;

    if (
      observation.valueInteger !== undefined
    ) {
      value =
        observation.valueInteger;
    } else if (
      observation.valueQuantity
        ?.value !== undefined
    ) {
      value =
        observation.valueQuantity.value;

      unit =
        observation.valueQuantity.unit ??
        observation.valueQuantity.code ??
        null;
    } else if (
      observation.valueString !== undefined
    ) {
      value =
        observation.valueString;
    } else if (
      observation.valueBoolean !== undefined
    ) {
      value =
        observation.valueBoolean;
    }

    result[key] = {
      value,
      unit,
      originalLabel:
        label,
    };
  }

  return result;
}

/**
 * Find a value from the normalized observation map using one or more
 * possible human-readable labels.
 *
 * Example:
 *
 * ["ECOG performance status", "ECOG"]
 */
function findObservationValue(
  observations: Record<
    string,
    {
      value:
        | number
        | string
        | boolean
        | null;

      unit?: string | null;

      originalLabel: string;
    }
  >,
  possibleLabels: string[]
):
  | number
  | string
  | boolean
  | null {
  for (const label of possibleLabels) {
    const key =
      normalizeKey(label);

    if (
      key in observations
    ) {
      return observations[key].value;
    }
  }

  return null;
}

/**
 * Convert a FHIR CodeableConcept into readable text.
 *
 * Preference:
 * 1. code.text
 * 2. coding.display
 * 3. coding.code
 */
function getConceptText(
  concept?: CodeableConcept
): string | null {
  if (
    concept?.text?.trim()
  ) {
    return concept.text.trim();
  }

  const coding =
    concept?.coding?.find(
      (item) =>
        item.display?.trim() ||
        item.code?.trim()
    );

  if (
    coding?.display?.trim()
  ) {
    return coding.display.trim();
  }

  if (
    coding?.code?.trim()
  ) {
    return coding.code.trim();
  }

  return null;
}

/**
 * Infer a broad primary cancer diagnosis from condition text.
 *
 * This does NOT use patient-specific disease names.
 *
 * It simply selects the first condition that looks oncologic.
 *
 * More sophisticated disease normalization can later be handled
 * with ICD/SNOMED mappings or a terminology service.
 */
function inferPrimaryCancerType(
  conditions: string[]
): string | null {
  const oncologyTerms = [
    "cancer",
    "carcinoma",
    "adenocarcinoma",
    "sarcoma",
    "lymphoma",
    "leukemia",
    "melanoma",
    "myeloma",
    "tumor",
    "neoplasm",
    "nsclc",
  ];

  const match =
    conditions.find((condition) => {
      const value =
        condition.toLowerCase();

      return oncologyTerms.some(
        (term) =>
          value.includes(term)
      );
    });

  return match ?? null;
}

/**
 * Extract common stage notation generically.
 *
 * Examples:
 * Stage III
 * Stage IV
 * Stage 4
 */
function inferStage(
  conditions: string[]
): string | null {
  const stagePattern =
    /\bstage\s+(0|i{1,3}|iv|v|[0-5])\b/i;

  for (const condition of conditions) {
    const match =
      condition.match(stagePattern);

    if (match) {
      return match[0];
    }
  }

  return null;
}

function calculateAge(
  birthDate?: string
): number | null {
  if (!birthDate) {
    return null;
  }

  const birth =
    new Date(birthDate);

  if (
    Number.isNaN(
      birth.getTime()
    )
  ) {
    return null;
  }

  const today =
    new Date();

  let age =
    today.getFullYear() -
    birth.getFullYear();

  const monthDifference =
    today.getMonth() -
    birth.getMonth();

  if (
    monthDifference < 0 ||
    (
      monthDifference === 0 &&
      today.getDate() <
        birth.getDate()
    )
  ) {
    age -= 1;
  }

  return age;
}

/**
 * Convert labels into stable machine keys.
 *
 * Examples:
 *
 * "ECOG performance status"
 * -> "ecogPerformanceStatus"
 *
 * "Total bilirubin"
 * -> "totalBilirubin"
 *
 * "Absolute Neutrophil Count"
 * -> "absoluteNeutrophilCount"
 */
function normalizeKey(
  value: string
): string {
  const words =
    value
      .trim()
      .replace(
        /[^a-zA-Z0-9]+/g,
        " "
      )
      .split(/\s+/)
      .filter(Boolean);

  if (
    words.length === 0
  ) {
    return "";
  }

  return (
    words[0].toLowerCase() +
    words
      .slice(1)
      .map(
        (word) =>
          word.charAt(0).toUpperCase() +
          word.slice(1).toLowerCase()
      )
      .join("")
  );
}

function unique(
  values: string[]
): string[] {
  return Array.from(
    new Set(
      values
        .map(
          (value) =>
            value.trim()
        )
        .filter(Boolean)
    )
  );
}

function isNonEmptyString(
  value:
    | string
    | null
    | undefined
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

function slugify(
  value: string
): string {
  return value
    .toLowerCase()
    .trim()
    .replace(
      /[^a-z0-9]+/g,
      "-"
    )
    .replace(
      /^-|-$/g,
      ""
    );
}