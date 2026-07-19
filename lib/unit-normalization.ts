/**
 * Generic clinical unit normalization utilities.
 *
 * PURPOSE
 * -------
 *
 * Patient records and clinical trials may express equivalent
 * measurements using different units.
 *
 * Example:
 *
 * Patient:
 * Platelets = 182 x 10^3/uL
 *
 * Trial:
 * Platelets >= 100000/uL
 *
 * These values are equivalent to:
 *
 * 182000/uL >= 100000/uL
 *
 * This module converts supported compatible units into a common
 * canonical representation before rules.ts compares them.
 *
 * IMPORTANT
 * ---------
 *
 * We only convert units when we explicitly know the conversion.
 *
 * We NEVER guess.
 *
 * Unsupported or incompatible units return null so the rule engine
 * can produce NEEDS_REVIEW instead of making an unsafe comparison.
 */

export type NormalizedMeasurement = {
    value: number;
  
    unit?: string;
  
    converted: boolean;
  
    originalValue: number;
  
    originalUnit?: string;
  };
  
  type ConversionRule = {
    canonicalUnit: string;
  
    multiplier: number;
  };
  
  /**
   * Normalize common unit spelling differences.
   */
  export function normalizeUnit(
    unit?: string | null
  ): string | undefined {
    if (!unit) {
      return undefined;
    }
  
    return unit
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "")
      .replace(/μ/g, "u")
      .replace(/µ/g, "u")
      .replace(/\^/g, "")
      .replace(/×/g, "x");
  }
  
  /**
   * Explicit conversion table.
   *
   * Add conversions here only when they are mathematically and
   * clinically unambiguous.
   *
   * The system remains generic because conversions are based on units,
   * not on individual patients.
   */
  const CONVERSIONS: Record<
    string,
    ConversionRule
  > = {
    // ----------------------------------------------------------
    // Cell counts
    // ----------------------------------------------------------
  
    "/ul": {
      canonicalUnit: "/uL",
      multiplier: 1,
    },
  
    "cells/ul": {
      canonicalUnit: "/uL",
      multiplier: 1,
    },
  
    "10*3/ul": {
      canonicalUnit: "/uL",
      multiplier: 1000,
    },
  
    "10x3/ul": {
      canonicalUnit: "/uL",
      multiplier: 1000,
    },
  
    "10e3/ul": {
      canonicalUnit: "/uL",
      multiplier: 1000,
    },
  
    "10^3/ul": {
      canonicalUnit: "/uL",
      multiplier: 1000,
    },
  
    "k/ul": {
      canonicalUnit: "/uL",
      multiplier: 1000,
    },
  
    // ----------------------------------------------------------
    // Hemoglobin / concentration
    // ----------------------------------------------------------
  
    "g/dl": {
      canonicalUnit: "g/dL",
      multiplier: 1,
    },
  
    "g/l": {
      canonicalUnit: "g/dL",
      multiplier: 0.1,
    },
  
    // ----------------------------------------------------------
    // Common chemistry
    // ----------------------------------------------------------
  
    "mg/dl": {
      canonicalUnit: "mg/dL",
      multiplier: 1,
    },
  
    "mmol/l": {
      canonicalUnit: "mmol/L",
      multiplier: 1,
    },
  
    "meq/l": {
      canonicalUnit: "mEq/L",
      multiplier: 1,
    },
  
    // ----------------------------------------------------------
    // Percentage
    // ----------------------------------------------------------
  
    "%": {
      canonicalUnit: "%",
      multiplier: 1,
    },
  
    // ----------------------------------------------------------
    // Time
    // ----------------------------------------------------------
  
    "ms": {
      canonicalUnit: "ms",
      multiplier: 1,
    },
  
    // ----------------------------------------------------------
    // Age
    // ----------------------------------------------------------
  
    "years": {
      canonicalUnit: "years",
      multiplier: 1,
    },
  
    "year": {
      canonicalUnit: "years",
      multiplier: 1,
    },
  };
  
  /**
   * Convert a measurement into its canonical representation.
   */
  export function normalizeMeasurement(
    value: unknown,
    unit?: string | null
  ): NormalizedMeasurement | null {
    const numericValue =
      Number(value);
  
    if (
      Number.isNaN(
        numericValue
      )
    ) {
      return null;
    }
  
    const normalizedUnit =
      normalizeUnit(unit);
  
    /**
     * No unit supplied.
     *
     * We can preserve the numeric value, but cannot perform
     * unit conversion.
     */
    if (!normalizedUnit) {
      return {
        value:
          numericValue,
  
        unit:
          undefined,
  
        converted:
          false,
  
        originalValue:
          numericValue,
  
        originalUnit:
          undefined,
      };
    }
  
    const conversion =
      CONVERSIONS[
        normalizedUnit
      ];
  
    /**
     * Unknown unit.
     *
     * Do not guess.
     */
    if (!conversion) {
      return null;
    }
  
    return {
      value:
        numericValue *
        conversion.multiplier,
  
      unit:
        conversion.canonicalUnit,
  
      converted:
        conversion.multiplier !== 1,
  
      originalValue:
        numericValue,
  
      originalUnit:
        unit ?? undefined,
    };
  }
  
  /**
   * Determine whether two normalized measurements can be compared.
   */
  export function areUnitsCompatible(
    firstUnit?: string,
    secondUnit?: string
  ): boolean {
    /**
     * If neither side has a unit, numeric comparison is possible.
     */
    if (
      !firstUnit &&
      !secondUnit
    ) {
      return true;
    }
  
    /**
     * If only one side has a unit, we cannot safely prove
     * compatibility.
     */
    if (
      !firstUnit ||
      !secondUnit
    ) {
      return false;
    }
  
    return (
      normalizeUnit(firstUnit) ===
      normalizeUnit(secondUnit)
    );
  }
  
  /**
   * Normalize both patient and trial values before comparison.
   */
  export function normalizeForComparison(
    patientValue: unknown,
    patientUnit: string | null | undefined,
    requiredValue: unknown,
    requiredUnit: string | null | undefined
  ):
    | {
        patient: NormalizedMeasurement;
        required: NormalizedMeasurement;
      }
    | null {
    const patient =
      normalizeMeasurement(
        patientValue,
        patientUnit
      );
  
    const required =
      normalizeMeasurement(
        requiredValue,
        requiredUnit
      );
  
    if (
      !patient ||
      !required
    ) {
      return null;
    }
  
    if (
      !areUnitsCompatible(
        patient.unit,
        required.unit
      )
    ) {
      return null;
    }
  
    return {
      patient,
      required,
    };
  }