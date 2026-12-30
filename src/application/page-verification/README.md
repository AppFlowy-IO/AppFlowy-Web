# Verification field

Web and Desktop use native database field type `20` (`19` is Formula).
A field has its ordinary field ID, field order, name, icon and view settings.
Its type option stores the Cloud `property_id` generation; claims, verifier
identity and expiration never enter row cells or the content CRDT.

`native.ts` owns schema binding and guarded lifecycle changes. Explicit
conversion keeps the original field ID, source cells and source type options.
Native calculation settings remain dormant while Cloud settings control the
Verification aggregate. Converting back to the source type restores that data.
Ordinary cell editors, templates and bulk writes cannot set Verification values.

A database needs one Verification field, and no client adds a second one. Two
people who add it at the same moment still create two: Cloud gives both the same
property. Every field bound to that property then shows the same records. Where
one field is needed (grouping, setup, adding), all clients take the bound field
with the smallest ID. Nothing is cleaned up on its own.

Deleting the last field of the property, or giving it another type, also deletes
the claims in Cloud. The claims stay while another field shows them, and when the
field has an old or no `property_id`: then only the document changes, the question
says so, and undo brings the field back. What the question promised to keep is
never deleted, even if the other field is gone by then.

Deleting claims cannot be taken back, so it is the last step before the change of
the document: everything the change needs is loaded first, and a failure before
that step changes nothing. After it, only another type or binding of the field can
stop the change. A menu that is gone since the question does not stop it either.

A server that does not say `enable_page_verification` is an older one: once its answer
is known, it is not asked about verification, and nothing of it is shown.

Only the official AppFlowy Cloud ties verification to a paid plan. There, `eligible`
in Cloud's answers says whether the plan includes it. A self-hosted server has no
limit, and as long as the hosting is not known, no plan is advertised and the server
decides. `WorkspacePlanPolicy.verificationRequiresUpgrade` is the only place for this
rule. Reading, view settings and deleting the property never need a plan.

"Reconnect Verification" connects all fields to the property that Cloud has now. The
field of a copied database names no property: it has no claims to lose or to clear
until somebody reconnects it. A linked grid in a row template has only a copy of the
fields: changing or deleting it there leaves the claims alone, and the property
cannot be added there.

`PageVerificationControl` is the button with the details, the renewal and the removal.
Removing asks first, because nobody can bring the claim back. The question belongs to
one claim: it closes when somebody else removes or renews the page meanwhile. The second
click of a double click never answers a question that has just opened
(`useDoublePressGuard`). A panel whose button is gone stays closed when the button comes
back. On phones and in narrow windows, the control stands below the title
(`VerificationHeader`) and opens a sheet. Phones show pages read-only but can still verify
them, unless the page is locked. In links (title bar, breadcrumb block, search, mentions),
`VerificationMark` only shows the status and leaves the click to the link. In a narrow path
of pages, the marks of the links and the word of the status make room for the names.

`VerificationDatabaseValues` watches raw row orders, including rows currently
excluded by filters. It registers authenticated, generation-checked readers
with `external-fields.ts`; linked views independently own their registrations.
The claim and property stores discard dormant authorization and fence obsolete
responses after mutations, permission changes or subscription teardown.
Changing row membership keeps subscriptions for existing rows. A row that this
client has created counts as unverified until Cloud answers for it, so that it
shows up in its group at once. Concurrent
subscribers share in-flight reads, and claim versions prevent late actions
from overwriting a newer renewal or removal.

Filters and sorts use the normal Yjs filter tree and ordered sort list. There
is no separate Cloud filter or sort setting and no post-query row projection.
The typed predicate codec in `database-yjs/fields/verification` uses Desktop's
PascalCase enum names and exact signed 64-bit UTC microsecond bounds.
Released apps do not know type `20`. When they change any filter of a view, they
save all of its filters again and this one becomes a text filter with the same
content. It still counts, and gets its type back when it is edited. When the field
gets another type, the rule has no effect until somebody edits it: it hides no
rows, fills nothing into new rows, and stays as it is stored.

| Snapshot | Empty | Negative predicates | Ascending order |
| --- | --- | --- | --- |
| Unverified | Yes | Evaluated normally | First known status |
| Verified | No | Evaluated normally | Second known status |
| Expired | No | Evaluated normally | Third known status |
| Unknown / unavailable | Unknown | Never matches | Last in both directions |

Within a known status, finite expiration precedes indefinite expiration.
Descending reverses known values only. Expiration bounds are inclusive;
a bounded predicate cannot match an indefinite or unverified snapshot.
Formulas and calculations use the same ephemeral reader and cannot fall back
to cells preserved from an earlier field type.

Grouping and calculation selections remain in Cloud view settings, as on
Desktop. A view is grouped by status also when it was grouped by a property that
became Verification since then: its native group setting still names that column.
Status grouping cannot be edited by moving cards between groups.
History and templates retain the native schema without loading live claims.

Focused regression tests:

```sh
pnpm exec jest src/application/page-verification src/components/page-verification \
  src/application/database-yjs/__tests__/verification --runInBand --coverage=false
pnpm exec playwright test --config=playwright.integrations.config.ts \
  --project=chromium verification.spec.ts
```

The browser fixture runs production components, Yjs, HTTP readers and query
selectors in an isolated browser context. Cloud responses are simulated; it
does not validate a deployed Cloud service or authorization policies.
