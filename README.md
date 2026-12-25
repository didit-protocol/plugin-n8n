# @didit-protocol/n8n-nodes-didit

Didit nodes for [n8n](https://n8n.io). Start identity verifications from your workflows, screen people and companies, verify phone numbers and email addresses, check companies in official registries, send transactions to transaction monitoring, and react to Didit results the moment they are ready.

[Didit](https://didit.me) is infrastructure for identity and fraud: KYC, KYB, AML screening with ongoing monitoring, phone and email verification, Bank Link, transaction monitoring and authentication through one API.

- [Installation](#installation)
- [Credentials](#credentials)
- [Didit node: operations](#didit-node-operations)
- [Didit Trigger](#didit-trigger)
- [Example workflows](#example-workflows)
- [Compatibility](#compatibility)
- [Resources](#resources)

## Installation

In n8n, open **Settings > Community Nodes**, select **Install**, and enter `@didit-protocol/n8n-nodes-didit`. See the n8n [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for self-hosted instances.

## Credentials

1. Sign in to the [Didit Business Console](https://business.didit.me) and open **Developers > API keys**.
2. Copy the API key of the application you want n8n to use. Use a sandbox application while you build: sandbox checks return test results.
3. In n8n, create a **Didit API** credential and paste the key. n8n tests it straight away.

The key is sent in the `x-api-key` header, only over HTTPS: the node and the credential test refuse a Base URL that does not start with `https://`, and neither follows redirects. Keep **Base URL** at its default unless Didit gave you another API address.

A key can be scoped in the Console (read or write per resource, some workflows only, an IP list). The credential test lists workflows: a wrong, revoked or expired key fails with that reason, and a valid key without access to workflows says so. You can save such a key and use it for the operations its access covers.

## Didit node: operations

| Resource | Operations |
|---|---|
| **Session** | Create (from one of your Didit workflows), Get Decision, Get Many, Update Status (approve, decline, ask to resubmit), Delete, Generate PDF |
| **AML Screening** | Screen a person or a company, optionally kept under ongoing monitoring |
| **Phone Verification** | Send Code, Check Code |
| **Email Verification** | Send Code, Check Code |
| **KYB Registry** | Search Company (by name or registration number), Select Company (fetch the registry record and create a business verification) |
| **Transaction** | Create (send it to transaction monitoring), Get |
| **Blocklist** | Add or remove the face, document, phone or email of a session |
| **List** | Add Entry (a value, or the value taken from a session), Remove Entry |
| **Bank** | Create Bank Link, Get Account, Get Balances |

### Sessions follow your Didit workflows

**Session > Create** lists the workflows of your Didit application, each at its latest published version (the version a new session runs; drafts are not listed). The checks a session runs (ID document, liveness, face match, AML, proof of address, phone, email, database validation, KYB and so on) are the ones you configured for that workflow in the Console, so the node stays in step with the Console without extra setup. **Get Decision** and the trigger return every check's result.

The create operation returns the verification `url`: send it to the user, or let Didit email it (**Send Notification Email**).

### Crypto transactions

For a crypto transfer, set **Currency** to the asset symbol, **Currency Kind** to **Crypto Asset** and **Network** to its blockchain (for example `ETH`, `TRON` or `BASE`; always set it for tokens such as USDT or USDC that exist on several networks). Didit runs the wallet screening configured for your application only on transactions marked as crypto. Put the counterparty wallet address in **Counterparty**.

### Deleting a session

**Session > Delete** deletes the session with its images, extracted data and results, and its face data. Turn on **Erase All Face Data of This User** to also erase every face template Didit holds for that person.

Deleting a business (KYB) session also deletes every KYC and KYB verification that session created for its key people and corporate owners, whatever the face data setting.

### Errors

The node shows Didit's own reason and code when the answer carries one (for example `insufficient_credits`), and otherwise explains the status in plain English: a wrong, revoked or expired key, a key without access, a resource that does not exist, the rate limit, or Didit being temporarily unavailable. With **Settings > On Error > Continue**, a failed item is returned with its error and the other items keep going.

## Didit Trigger

The trigger starts a workflow when Didit sends an event:

| Event | When |
|---|---|
| Session Status Updated | A session changes status: Approved, Declined, In Review, Resubmitted, Abandoned, Expired and so on |
| Session Data Updated | Session data changes, for example after a review or an ongoing monitoring update |
| User Status Updated / User Data Updated | A user changes status, or their data changes (including ongoing monitoring) |
| Business Status Updated / Business Data Updated | The same for businesses |
| Transaction Created / Transaction Status Updated | Transaction monitoring events and alerts (sent for live applications only) |

**Setup is automatic.** When you activate the workflow, the trigger creates a webhook destination in your Didit application for the selected events, and deletes it when you deactivate the workflow. You do not need to copy any URL or secret.

**Your n8n instance must be reachable over HTTPS.** Didit sends events only to public HTTPS addresses. On a self-hosted instance, set the `WEBHOOK_URL` environment variable to its public HTTPS address.

If the destination is paused, set to another payload version or subscribed to other events, activating the workflow corrects it in place, keeping its signing key and delivery history. Before deleting a destination, the trigger reads its current address from Didit: it never changes or deletes a destination that points to another address, for example one moved to another n8n instance or registered by a copy of this workflow. If Didit cannot delete the destination when you deactivate the workflow, n8n reports the error.

**Every delivery is verified.** The trigger checks the `X-Signature-V2` signature (or `X-Signature` over the raw body) with the destination's signing key, and accepts the previous key's signature for the 24 hours after a rotation in the Console. The signed `timestamp` in the body must equal `X-Timestamp` and be at most 5 minutes old, so an old delivery cannot be replayed. A delivery that fails the check gets `401` and does not start the workflow. When the trigger cannot look up the signing key, it answers `503`, and Didit retries the delivery.

The signing key is never stored in the workflow. The trigger keeps it in memory, separately for each workflow, trigger node and credential, reads it again from Didit at least every 10 minutes, and does not look it up more than once a minute. While the last lookup has failed, a delivery whose signature does not match the cached key also gets `503`, not `401`.

**Large numbers.** A whole number beyond 2^53 (9007199254740992) in an event, such as a numeric ID in your session metadata, reaches the workflow as a string with every digit, never rounded. Send such IDs to Didit as strings where you can.

**Repeated events.** A retried or resent event (same `event_id`) starts the workflow once within one n8n process. An event counts as processed only once n8n has started the workflow for it: if n8n cannot start it, the delivery fails and Didit's retry runs. A delivery that arrives while an earlier copy is still being handed over gets `503`, and Didit retries it. The record is kept in memory for up to 24 hours, and holds at most 10,000 events per n8n process, shared by every Didit Trigger in it: on a busy instance the oldest are forgotten sooner. It does not survive a restart and is not shared between n8n webhook processes in queue mode. Make the actions after the trigger safe to run twice for one `event_id`.

## Example workflows

Import them from **Workflows > Import from File**, then pick your Didit credential and workflow in each Didit node.

- [`examples/kyc-on-form-submit.json`](examples/kyc-on-form-submit.json): an n8n form creates a verification session, Didit emails the link, and the workflow saves the `session_id` with the person's details in an n8n Data Table. When the Didit Trigger reports a change, the workflow continues only if it finds that `session_id` in the table, so sessions created elsewhere in your Didit application are ignored. It then re-reads the session's current decision and routes the result (approved, declined) for that account. Create the Data Table first, with the text columns `session_id`, `email` and `name`, and pick it in both Data Table nodes.
- [`examples/aml-screen-new-crm-contact.json`](examples/aml-screen-new-crm-contact.json): a new contact posted by your CRM is screened and kept under ongoing monitoring; hits go to compliance review.
- [`examples/kyb-new-business-account.json`](examples/kyb-new-business-account.json): a new business account is looked up in its country's company registry by registration number and the registry record is fetched. For a US company, send the state as `country_code`, such as `US-CA`.

The two templates started by a webhook accept only requests carrying a secret header. Create a **Header Auth** credential for each with a long random value, and have your CRM or app send it. They cannot be activated until you do.

## Compatibility

Built with the n8n node CLI and tested with n8n 2.49. No runtime dependencies.

## Development

```bash
npm ci
npm run lint
npm test
npm run build
```

Releases are published to npm with provenance by GitHub Actions when a `v*` tag matching the `package.json` version is pushed. The workflow signs in to npm through trusted publishing, so no npm token is stored. A prerelease version, such as `0.2.0-beta.1`, goes to the `next` dist-tag; a stable version goes to `latest`.

## Resources

- [Didit documentation](https://docs.didit.me)
- [Didit webhooks](https://docs.didit.me/integration/webhooks)
- [Verification statuses](https://docs.didit.me/integration/verification-statuses)
- [n8n community nodes](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE.md)
