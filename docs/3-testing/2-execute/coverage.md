---
title: Coverage
description: Link material behavior to assertions or explain each gap.
---

An inventory helps find behavior; assertion-bearing cases provide the evidence. A count of files or declarations is not a coverage claim.

## Inventory

Inventory material functions, routes, actions, components, and package entrypoints. Map existing assertions before adding proof. Record the source owner and observable test ID.

| Source behavior           | Required proof                                                                                        | Coverage example                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Pure transformation       | Input/output, empty and boundary cases, relevant invalid input                                        | Website `getCountryLabel` uses room names and stable fallback |
| Exported package function | Public consumer import plus behavioral contract                                                       | Testing CLI validates and runs one declared suite             |
| Persistence or mutation   | Success, invalid input, denied actor, no partial/unrelated change, retry/idempotency where applicable | Website invitation and access-action suites                   |
| Renderer                  | Playwright reaches the source-owned renderer and asserts its output                                   | Stimulus map unit logic plus staff browser workflow           |
| User route/workflow       | Actor, initial state, action, result, recovery/cleanup, accessibility                                 | Create, reload, and remove a uniquely named record            |
| Build/config/tool         | Real command or isolated filesystem/process behavior, including failure path                          | Docs generated block API remains synchronized                 |

Every material behavior needs evidence:

- Link each function to an assertion or justified exclusion.
- Test a renderer through its source-owned browser route.
- Use the cheapest reliable proof for non-render behavior.
- Do not create one test file per declaration.

A hygiene inventory helps discovery; it does not prove behavior.

## Evidence

|||[Direct]

Link directly when a case asserts the declaration's contract. Browser evidence must reach and check the source-owned renderer. For other behavior, choose the cheapest reliable unit, source-contract, API, or integration proof.

|||

|||[Owner-covered]

Use owner-covered for a private helper exercised through its owning operation. Name the case and explain why a direct link would duplicate the contract. Do not claim branches the assertion does not reach.

|||

## Gaps

### Missing proof

Audit a complete source module at a time. Map existing direct and owner-covered assertions before adding missing cases. Include valid, invalid, boundary, and failure outcomes plus lifecycle states where applicable. Check negative guarantees such as no data leak, partial write, unrelated mutation, stale view, or fixture leak.

### Inventory limits

A source inventory helps discover unmapped behavior; it does not prove assertion quality, execution, or branch completeness. Exclude type-only declarations, generated code, external framework members, or private callbacks only with a clear ownership rationale. Keep changing counts, audit dates, and run status in the owning repository's README or ledger.

## Patterns

These optional examples illustrate durable proof patterns; they do not report current suite status.

===[Session refresh]

Exercise the full credential rotation: an expiring row triggers the provider request, credentials are encrypted on update, and a later lookup decrypts them. A request assertion alone misses broken storage. Local adapters prove application behavior, not provider availability.

===

===[Serializer ownership]

Higher-level rendering may exercise a serializer without proving its contract. Test exact output and rejection boundaries in `src/lib/runtime/content/markdown.ts`, including quoting, escaping, malformed pipe tables, raw-table indentation, and style removal. A query-link case caught double escaping: the link callback must reuse the escaped URL. Keep browser rendering and round-trip behavior as separate proofs.

===

===[Runtime types]

JavaScript callers can pass values outside a TypeScript union. Validate imported/runtime data at its boundary and assert invalid status rejection (`scraping/tests/collection.test.mjs`). Do not count type-only declarations as behavior.

===

===[Symlink boundary]

Scraping's Hygiene scanner must reject generated-source paths whose symlink targets resolve into `node_modules`. Test the resolved boundary with a symlink fixture, not only the textual path.

===

===[Email headers]

Website contact mail strips control characters before placing values in headers, normalizes addresses, and asserts HTML and text bodies. Cover CR/LF injection and malformed runtime values; types do not sanitize form or JavaScript input.

===

For collection and artifact accounting, see [Suite runs](/3-testing/2-execute/suites/) and [Results](/3-testing/2-execute/results/).
