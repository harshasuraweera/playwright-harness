---
name: testcase-import
description: Presets, mapping files and troubleshooting for importing TestRail, generic spreadsheet and JSON test cases with qeh import. Use when preparing or reviewing an import mapping or explaining an import report.
---

# Test-case import

## Presets (auto-detected)

| Preset | Detected by | Steps |
| --- | --- | --- |
| `testrail-csv`, `testrail-xlsx` | columns `ID`, `Title` and `Section`/`Section Hierarchy` or `Steps (Step)` | `Steps (Step)` + `Steps (Expected Result)`, rows without ID continue the previous case; or numbered text in `Steps` + `Expected Result` |
| `testrail-xml` | a `<suite>` root | `custom.steps_separated.step[]` (`content`, `expected`) or `custom.steps` text |
| `generic` | column-name synonyms (title, name, summary, steps, expected...) | separated or numbered free text |
| `json` | an array or `{ "cases": [...] }` | `steps: [{ action, expected }]` |

## Mapping file (`inputs/<file>.mapping.yaml`)

`map` links canonical fields (`id`, `title`, `section`, `priority`, `type`, `preconditions`, `steps`, `expected`, `stepsText`, `expectedText`, `refs`, `tags`) to a column or dotted XML/JSON path. `values.priority` maps custom priority labels to `critical|high|medium|low`. `mask` lists columns whose values are replaced by `<masked>` (people's names). `sheets` limits an XLSX import to named sheets. `approved` is the human gate.

## Reading the report

- Unmapped columns are not lost: they are kept per case under `extra`.
- `needs-clarification`: missing steps, no expected result, vague wording, or ambiguous steps. These are not rendered.
- Compound steps are advisory only.
- `changed` cases lose an earlier approval; `removed` cases stay as files with `status: removed`; stale tests are listed in `stale-tests.json`.
- Selection flags: `--section`, `--priority`, `--ids`, `--tag`. A selected import never marks other cases removed.
