# How it would work in production

The demo runs entirely on a laptop. In production these are the same pieces (rules, agents, dial,
approvals, traces) spread across three zones with different owners: **AWS** orchestrates and reasons,
**HitSystems' data centre** remains the source of truth and the **shop** sells without depending on
AWS.

## 1. Overall flow

```mermaid
flowchart TD
    subgraph IN["Inputs · HitSystems data centre"]
        E1["sanPedro<br/>device status,<br/>errors, sync"]
        E2["SQL Server<br/>tickets"]
        E3["Asterisk<br/>calls"]
        E4["ERP<br/>invoices · to be confirmed"]
    end

    subgraph AWS["AWS · eu-west-1"]
        EB["EventBridge<br/>single entry point"]
        RULES{"Deterministic rules<br/>cost 0"}
        OK["Resolved without AI<br/>most cases"]
        SF["Agent<br/>SQS → Step Functions → Lambda"]
        LLM["Claude on Amazon Bedrock"]
        PG{"Policy Gate<br/>the dial"}
        APR["Asks first<br/>a person approves in the console"]
        LOG["Observe only / Blocks / Escalates<br/>recorded in the trace"]
        TG["Tool Gateway<br/>the only way out of AWS"]
    end

    subgraph OUT["Data centre → shop"]
        SP["sanPedro<br/>agent API v1"]
        TPV["Shop<br/>tocGame and devices"]
    end

    subgraph CODE["Code fixes"]
        GH["PR on GitHub"]
        HUM["A person reviews and merges"]
        CI["HitSystems' usual release"]
    end

    E1 & E2 & E3 & E4 --> EB
    EB --> RULES
    RULES -->|"a rule resolves it"| OK
    RULES -->|"judgement needed"| SF
    SF <-->|"reasons"| LLM
    SF -->|"wants to act"| PG
    PG -->|"Acts on its own / Acts and notifies"| TG
    PG --> APR
    APR -->|"approved"| TG
    PG --> LOG
    TG -->|"site-to-site VPN"| SP
    SP -->|"socket + API · already exists"| TPV
    SF -->|"bug confirmed with tests"| GH
    GH --> HUM
    HUM --> CI
    CI -->|"new version"| SP
```

**How to read it.** Everything comes in through a single point (EventBridge), and every step is
recorded in the case trace with its cost. The rules absorb the volume at a cost of 0: restarting a
locked payment terminal needs no AI. Only what requires judgement goes to an agent, and every agent
action goes through the Policy Gate, which decides according to the dial whether it acts on its own,
acts and notifies, asks first, only records it or blocks it. Agents do not touch the network:
everything leaves through the Tool Gateway, over VPN, towards sanPedro's agent API, which already
talks to each shop.

## 2. Example: a locked payment terminal

```mermaid
sequenceDiagram
    autonumber
    participant T as Shop (tocGame)
    participant SP as sanPedro
    participant R as Rules
    participant A as Device agent
    participant P as Policy Gate
    participant H as Person
    participant C as Code agent
    participant G as GitHub

    T->>SP: The payment terminal is not responding
    SP->>R: Device status event
    alt First lock and no payment in progress
        R->>SP: Restart payment terminal (cost 0)
        SP->>T: Restart, operational in seconds
    else It happens 3 times in an hour
        R->>A: Opens case: judgement needed
        A->>SP: History and fleet status
        A->>P: Request a technician visit
        P->>H: Asks first (it costs money)
        H-->>P: Approved
        P->>SP: Technician visit created
    else Same fault in several shops with the same version
        R->>A: Wave of locks
        A->>C: Possible bug in that version
        C->>C: Reads the code, reproduces with tests, fixes
        C->>G: Opens PR with passing tests
        H->>G: Reviews and merges
        G->>SP: Release through the usual process
        SP->>T: New version in the shops
    end
```

## 3. Adding a new agent

```mermaid
flowchart TD
    A["Business user<br/>describes the agent<br/>in the console"] --> B["Agent creator<br/>writes manifest,<br/>prompt and tools"]
    B --> C["PR on GitHub"]
    C --> D["CI: validation,<br/>tool contract tests<br/>and evals"]
    D -->|"fails"| B
    D -->|"passes"| E["A person<br/>reviews and merges"]
    E --> F["Infrastructure pipeline<br/>Lambda + its own IAM role<br/>+ alarms + AppConfig entry"]
    F --> G["Starts in<br/>Observe only"]
    G --> H["Moves up the dial<br/>when the metrics<br/>justify it"]
```

Adding an agent does not touch the runtime: it is a folder in `agents/`, its tools and an entry in
the infrastructure. In the demo the agent is hot-loaded on merge; in production it is deployed as its
own Lambda, with its own role, budget and concurrency limit, so that a runaway agent does not leave
the others without capacity.

## 4. The autonomy dial

```mermaid
flowchart LR
    S["Observe only<br/>records, does not execute"] --> AP["Asks first<br/>a person approves"]
    AP --> N["Acts and notifies<br/>executes and notifies"]
    N --> AU["Acts on its own"]
    X["Conditions<br/>payment in progress, peak hours,<br/>too many retries"] -.->|"can only lower or block"| AP
```

Every action has a default ceiling, which can be adjusted per customer or per shop (for example, 365
on “Asks first” while the rest are on “Acts on its own”). It is changed on the fly, without
deploying. Conditions can only lower that ceiling or block, never raise it.

## 5. From the demo to production

| In the demo | In production |
|---|---|
| Node server on a laptop | Lambda + Step Functions in eu-west-1 |
| Claude API directly | Claude on Amazon Bedrock, with the data in the EU |
| In-memory events | EventBridge + SQS |
| `config/policies.yaml` | AppConfig: the dial is changed on the fly |
| `data/state.json` | Managed database for cases and traces |
| Device simulator | sanPedro, through its agent API v1 and VPN |
| Sample tickets | Ticketing SQL Server, through the Tool Gateway |
| `payment-terminal/` folder | The real tocGame and sanPedro repositories |
| Merge detected by polling | GitHub webhook + CI/CD with evals |
| Local console | The same console, with access by user and role |

## 6. Rules that do not change

- **A bakery must be able to sell even if AWS is down.** None of this is part of tocGame's start-up
  or sales path.
- **Nothing high-volume goes through the model.** Rules first; AI only for what is left.
- **No agent merges or deploys.** It opens PRs; a person merges.
- **Every action goes through the dial**, with the customer → shop → device scope in every case,
  policy, budget and trace.
- **Budget per case, per agent and per day**, with an automatic cut-off.

Still to be confirmed to settle the details: the invoicing ERP, the monthly case volume and whether
there is already an AWS account.
