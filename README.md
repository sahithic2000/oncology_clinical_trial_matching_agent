# OncoMatch

OncoMatch is an AI-powered oncology clinical trial pre-screening prototype built for a healthcare AI hackathon.

## What it does

The application:

- Loads one synthetic oncology patient at a time

- Extracts relevant clinical context such as cancer type, stage, biomarkers, prior therapies, ECOG status, and labs

- Searches [ClinicalTrials.gov](http://ClinicalTrials.gov) for potentially relevant trials

- Supports explainable clinical trial pre-screening

- Is designed to evaluate trial criteria using a combination of deterministic rules and LLM reasoning

## Safety

This is a research prototype only.

OncoMatch does not determine final clinical trial eligibility. Final eligibility must be confirmed by the clinical trial study team.

All patient data used in the prototype is synthetic.

## Getting Started

Install dependencies:

```bash

npm install

