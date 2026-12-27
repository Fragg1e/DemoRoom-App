# Publish DemoRoom’s notices

The web app provides `/privacy` and `/copyright`. The privacy page describes the app’s actual data flows. The operator supplies facts that depend on the deployment. The copyright page lists what a notice and counter-notice should contain and links to the configured mailbox.

## Finish the privacy notice

1. Identify who operates the service and makes decisions about personal data. Use the actual person or legal entity name and set up a monitored privacy contact. Confirm the operator’s location and which laws apply to a worldwide release, including markets where the product is offered, the audience’s age, and the operator’s vendors. The notice should cover the relevant requirements for those markets. [GDPR Article 13](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng)
2. Verify where the application, databases, recordings, email, logs and backups are processed. Write the actual retention periods or criteria, and include incident and rights-request procedures. Include applicable legal bases, cross-border disclosures and safeguards, rights and complaints, and any required representative or additional contacts.
3. Store the following structure in an operator-managed UTF-8 JSON file and set `LEGAL_CONFIG_FILE` to its path. Every value is public once configured. Use your actual facts in place of the bracketed prompts. Mount the file read-only inside the container if using Docker. Keep credentials and internal addresses in your restricted environment file.

```json
{
  "privacy": {
    "operator": "[full legal operator name]",
    "contact": "privacy@example.test",
    "effectiveDate": "2026-01-01",
    "providersAndLocations": "[providers or categories, processing locations, and applicable transfer disclosures]",
    "retention": "[actual retention periods or criteria for accounts, recordings, logs, backups and cases]",
    "applicableRights": "[regional rights, how to exercise them, applicable legal bases and additional contacts]"
  },
  "copyright": {
    "email": "copyright@example.test"
  }
}
```

Confirm that the web and native registration flows can reach the notice and that a request through the public mailbox reaches the operator. Without a legal config, the service displays its built-in app description, explains that operator details are pending, and uses the general support address for copyright reports if one is configured.

## Set up the copyright mailbox

Use a private, monitored inbox with named staff and a backup responder. The support fallback is a general reporting contact. For a U.S. operation seeking the hosting safe harbor, review eligibility with counsel, designate an agent, register the agent with the Copyright Office, and publish the same contact details on the site. Add the optional `designatedAgent` object under `copyright` only after that designation, using `name`, `address` and `phone`. Keep the registration current. Review notice-and-action duties separately for the markets in scope. [U.S. Copyright Office](https://www.copyright.gov/512/) · [DMCA designated agent directory](https://www.copyright.gov/dmca-directory/) · [EU Digital Services Act](https://eur-lex.europa.eu/eli/reg/2022/2065/oj)

## Process a case

1. Give the report an internal case ID. Record the received date, handler, link or recording reference, decision and follow-up dates in a restricted case log. Keep the notice and counter-notice in restricted storage. Avoid copying private links or claimants’ contact details into chat, issue trackers or public logs.
2. Check the submission against the published requirements. If details are missing, request the information needed to identify or assess the material. Escalate unclear rights, conflicting claims or foreign notices to counsel.
3. Locate the exact recording before changing access. From the built backend with the intended MongoDB environment, pipe a recording ID or listening link to `node scripts/moderate.mjs recording locate`. An absolute URL must match `PUBLIC_ORIGIN`. A listening set can return multiple candidate IDs, so match the specific recording and version before proceeding. Record the ID privately before withdrawal retires the link.
4. When a qualifying notice calls for action, promptly disable the verified recording using `node scripts/moderate.mjs recording withdraw DEMO_ID`. Verify fresh access fails through the relevant band, listening link, set or sync path. Promptly notify the uploader through a verified channel and explain how to submit a counter-notice. Preserve evidence according to the operator’s retention and legal-hold policy. The withdrawal operates at demo level and leaves existing local downloads with recipients.
5. On a qualifying U.S. counter-notice, promptly forward a copy to the original claimant and notify them that access will be restored under the statutory process. Track the 10–14 business-day restoration window after receipt of the counter-notice. If the agent receives notice of a filed court action seeking a restraining order concerning the material, keep access disabled and escalate to counsel. Check other active holds before restoring. Use `node scripts/moderate.mjs recording restore DEMO_ID` after the applicable review. Restored recordings become available to band members, and any new sharing needs a new link and approvals. [17 U.S.C. § 512](https://www.copyright.gov/title17/92chap5.pdf#page=15)
6. Track substantiated repeat-infringement cases and apply the operator’s counsel-reviewed repeat-infringer policy. The account suspension command is available for access enforcement. Rehearse intake, withdrawal, notification, counter-notice review and restoration using a synthetic recording before accepting public uploads. [U.S. Copyright Office](https://www.copyright.gov/512/)
