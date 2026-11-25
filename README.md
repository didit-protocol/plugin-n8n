# n8n-nodes-didit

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

In n8n, open **Settings > Community Nodes**, select **Install**, and enter `n8n-nodes-didit`. See the n8n [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for self-hosted instances.

## Credentials

1. Sign in to the [Didit Business Console](https://business.didit.me) and open **Developers > API keys**.
2. Copy the API key of the application you want n8n to use. Use a sandbox application while you build: sandbox checks return test results.
3. In n8n, create a **Didit API** credential and paste the key. n8n tests it straight away.

The key is sent in the `x-api-key` header. Keep **Base URL** at its default unless Didit gave you another API address. A key can be scoped in the Console (read or write per resource, some workflows only, an IP list): the node reports a missing permission in plain English.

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

**Session > Create** lists the workflows of your Didit application. The checks a session runs (ID document, liveness, face match, AML, proof of address, phone, email, database validation, KYB and so on) are the ones you configured for that workflow in the Console, so the node stays in step with the Console without extra setup. **Get Decision** and the trigger return every check's result.

The create operation returns the verification `url`: send it to the user, or let Didit email it (**Send Notification Email**).

### Deleting a session

**Session > Delete** deletes the session with its images, extracted data and results, and its face data. Turn on **Erase All Face Data of This User** to also erase every face template Didit holds for that person.

### Errors

The node translates Didit's answers into plain English: a wrong, revoked or expired key, a key without access, a resource that does not exist, the rate limit, or Didit being temporarily unavailable. With **Settings > On Error > Continue**, a failed item is returned with its error and the other items keep going.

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

**Every delivery is verified.** The trigger checks the `X-Signature-V2` signature (or `X-Signature` over the raw body) with the destination's secret, accepts the previous secret for the 24 hours after a rotation in the Console, and rejects deliveries older than 5 minutes. A delivery that fails the check gets `401` and does not start the workflow. If Didit retries or you resend an event, the workflow runs once per `event_id`.

## Example workflows

Import them from **Workflows > Import from File**, then pick your Didit credential and workflow in each Didit node.

- [`examples/kyc-on-form-submit.json`](examples/kyc-on-form-submit.json): an n8n form creates a verification session and Didit emails the link; the Didit Trigger routes the decision (approved, declined).
- [`examples/aml-screen-new-crm-contact.json`](examples/aml-screen-new-crm-contact.json): a new contact posted by your CRM is screened and kept under ongoing monitoring; hits go to compliance review.
- [`examples/kyb-new-business-account.json`](examples/kyb-new-business-account.json): a new business account is looked up in its country's company registry by registration number and the registry record is fetched.

## Compatibility

Built with the n8n node CLI and tested with n8n 2.49. No runtime dependencies.

## Development

```bash
npm ci
npm run lint
npm test
npm run build
```

Releases are published to npm with provenance by GitHub Actions when a `v*` tag matching the `package.json` version is pushed.

## Resources

- [Didit documentation](https://docs.didit.me)
- [Didit webhooks](https://docs.didit.me/integration/webhooks)
- [Verification statuses](https://docs.didit.me/integration/verification-statuses)
- [n8n community nodes](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE.md)
