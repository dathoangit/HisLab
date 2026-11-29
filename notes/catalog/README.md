# HIS catalog — organization snapshot

Captured: **2026-11-21T07:16:25.126Z**  
Source: `172.16.16.23:5432/produce` schema `adempiere` (readonly secondary)

> Schema/metadata only. No patient row samples.

## Quick facts

| Metric | Value |
| --- | --- |
| Postgres | PostgreSQL 11.12 on x86_64-pc-linux-gnu, compiled by gcc (GCC) 4.8.5 20150623 (R |
| Base tables | 1210 |
| Views / other | 636 |
| `his_*` tables | 337 |
| `ad_*` tables | 223 |
| Columns | 55113 |
| Indexes | 2891 |
| Declared FKs | 0 |

## How core-backup treats this DB

- Project: `/var/www/core-backup-worker-BE`
- Profile: **adempiere** on database **produce**, schema **adempiere**
- Full dump: all readable tables → `full/<schema>.<table>.csv.zst`
- Append-only (ID watermark): `ad_changelog`, `ad_issue`, `ad_session`, `ad_pinstance*`, `ad_recentitem`, `his_sign_history`, `his_sms`
- Incremental CDC: from `ad_changelog` → `cdc/patch_*.csv.zst` (full current row) + `cdc/deletes_*.csv.zst`
- Details: `docs/backup-databases.md`, `docs/his-database.md` in core-backup

## Naming conventions (ADempiere)

- Soft delete: `isdeleted` (`Y`/`N`); active: `isactive` (`Y`/`N`)
- Audit: `created`, `createdby`, `updated`, `updatedby`, `ad_client_id`, `ad_org_id`
- PK: `{table}_id` (numeric); UUID: `{table}_uu`
- Prefer filters on indexed ids/dates — avoid full scan on huge fact tables

## Table prefixes (base tables)

| Prefix | Count |
| --- | ---: |
| `his_` | 337 |
| `ad_` | 223 |
| `c_` | 193 |
| `m_` | 122 |
| `a_` | 42 |
| `cm_` | 38 |
| `r_` | 28 |
| `pa_` | 27 |
| `pp_` | 23 |
| `t_` | 20 |
| `i_` | 19 |
| `hr_` | 18 |
| `gl_` | 14 |
| `asp_` | 13 |
| `k_` | 13 |
| `w_` | 11 |
| `b_` | 10 |
| `s_` | 10 |
| `ws_` | 7 |
| `exp_` | 5 |
| `oauth_` | 5 |
| `u_` | 5 |
| `dd_` | 4 |
| `imp_` | 4 |
| `fact_` | 3 |
| `flyway_` | 3 |
| `patient_` | 3 |
| `qm_` | 2 |
| `deps_` | 1 |
| `dual_` | 1 |

## Largest tables by approx rows (pg_class.reltuples)

| Table | ≈ rows | size |
| --- | ---: | --- |
| `ad_changelog` | 2,767,974,912 | 1087 GB |
| `ad_issue` | 116,731,024 | 107 GB |
| `his_service_product` | 44,070,568 | 67 GB |
| `ad_pinstance_para` | 43,715,012 | 11 GB |
| `his_130_xml4` | 40,991,352 | 20 GB |
| `his_service_detail` | 35,462,840 | 16 GB |
| `his_130_xml3` | 33,118,044 | 26 GB |
| `his_79a_xml4` | 31,511,408 | 13 GB |
| `his_sign_history` | 23,717,698 | 10110 MB |
| `his_79a_xml3` | 22,710,958 | 13 GB |
| `his_storage_document` | 21,107,708 | 19 GB |
| `ad_session` | 20,547,496 | 12 GB |
| `his_79a_xml2` | 17,181,264 | 9441 MB |
| `his_130_xml2` | 17,112,312 | 11 GB |
| `ad_pinstance` | 13,518,476 | 5281 MB |
| `his_service_medicaltest` | 12,580,070 | 20 GB |
| `his_service_group` | 11,573,553 | 5139 MB |
| `his_service_diagnosticimage` | 9,614,210 | 19 GB |
| `his_patient_disease` | 8,368,290 | 2923 MB |
| `his_invoice` | 6,633,834 | 7092 MB |
| `his_storage_documentline` | 6,613,174 | 3225 MB |
| `his_service_bed` | 4,899,531 | 4303 MB |
| `his_130_xml1` | 4,824,144 | 4821 MB |
| `his_invoice_total` | 4,418,493 | 3061 MB |
| `his_einvoice_manager` | 4,000,618 | 1390 MB |

## Largest tables by disk

| Table | size | ≈ rows |
| --- | --- | ---: |
| `ad_changelog` | 1087 GB | 2,767,974,912 |
| `ad_issue` | 107 GB | 116,731,024 |
| `his_service_product` | 67 GB | 44,070,568 |
| `his_130_xml3` | 26 GB | 33,118,044 |
| `his_patienthistory` | 20 GB | 3,660,254 |
| `his_130_xml4` | 20 GB | 40,991,352 |
| `his_service_medicaltest` | 20 GB | 12,580,070 |
| `his_storage_document` | 19 GB | 21,107,708 |
| `his_service_diagnosticimage` | 19 GB | 9,614,210 |
| `his_service_detail` | 16 GB | 35,462,840 |
| `his_79a_xml4` | 13 GB | 31,511,408 |
| `his_79a_xml3` | 13 GB | 22,710,958 |
| `ad_session` | 12 GB | 20,547,496 |
| `his_130_xml2` | 11 GB | 17,112,312 |
| `ad_pinstance_para` | 11 GB | 43,715,012 |
| `his_sign_history` | 10110 MB | 23,717,698 |
| `his_79a_xml2` | 9441 MB | 17,181,264 |
| `his_invoice` | 7092 MB | 6,633,834 |
| `his_checkup` | 5609 MB | 3,987,046 |
| `ad_pinstance` | 5281 MB | 13,518,476 |
| `his_service_group` | 5139 MB | 11,573,553 |
| `ad_attachment` | 4862 MB | 81,140 |
| `his_130_xml1` | 4821 MB | 4,824,144 |
| `his_service_bed` | 4303 MB | 4,899,531 |
| `his_storage_documentline` | 3225 MB | 6,613,174 |

## Files in this folder

| File | Content |
| --- | --- |
| `meta.json` | Connection + counts + backup context |
| `tables.json` | All relations + approx rows + size |
| `columns.json` / `columns-by-table.json` | Full column inventory |
| `indexes.json` | Index definitions |
| `foreign-keys.json` | Declared FKs (ADempiere often under-declares) |
| `prefixes.json` | Prefix histogram |
| `top-tables-*.json` | Rankings |

## How to use with MCP

1. Open this overview / `tables.json` / `columns-by-table.json` locally in Explorer.
2. Ask Cursor: describe table X / export filtered rows via `his_describe_table` / `his_export_csv`.
3. Re-dump anytime: `yarn catalog`

## Related docs elsewhere

- MedLable: `/var/www/MedLable/docs/HIS_DB_*.md` (MedLabel-focused)
- core-backup: `/var/www/core-backup-worker-BE/docs/his-database.md`
