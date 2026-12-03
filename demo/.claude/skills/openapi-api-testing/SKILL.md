---
name: openapi-api-testing
description: What qeh generates from an OpenAPI or Swagger description - happy path, negative, auth, stateful and cross-user cases - and how to improve a spec so coverage is complete. Use when working on API tests or reading the API coverage report.
---

# OpenAPI API testing

## Generated per operation

| Kind | When | Expectation |
| --- | --- | --- |
| happy | always | lowest declared 2xx; body validated against the response schema |
| missing-field, wrong-type, boundary | JSON body with properties; required query params | declared 400/422, else any 4xx |
| oversize, content-type | JSON body | declared 413/415/400, else any 4xx |
| bad-param, not-found | path params (numeric: not a number; string: unknown value); enum query params | declared 400/404/422, else any 4xx |
| no-auth, bad-auth | operation has security | declared 401, else any 4xx |
| wrong-role | `x-qeh-roles` lists roles and a configured role is outside it | declared 403 |
| flow | POST whose response carries the id a DELETE takes | create, delete, delete again (404) |
| cross-user | by-id operation built on a create and two roles | 403/404; `status: proposed` until a person confirms |

A 5xx never passes. Path parameters come from `example` values, or from a create operation (by name, `id` on the parent collection, or the value sent in its body); created objects are cleaned up afterwards.

## Making coverage complete

Add `example` to path parameters and request properties, declare error responses, add response schemas, and mark role-restricted operations with `x-qeh-roles`. `model/api-coverage.md` names every operation without a happy path or negative test and why.

## Sessions

Authenticated calls use `auth/<role>.json`, created by `qeh run` from the role credentials. Invalid credentials are sent according to the security scheme (cookie, bearer or API key).
