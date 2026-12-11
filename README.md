# Planproof

**Plan it. Approve it. Prove it.**

Planproof is an MCP gateway that sits between any AI agent and the real systems it acts on.

- **Reads pass through live.**
- **Writes are rehearsed.** They're recorded as a plan, and the agent gets back results with the same shape as the real ones, using placeholder values.
- **A human approves** all or part of the plan.
- **A deterministic executor** (no LLM) applies exactly the approved calls.
- **Every outcome is read back and verified.**
- **The agent's own report is audited** against that evidence.
- **Everything is sealed** in a hash-chained, signed ledger that anyone can verify offline.

> Built for LabLab **Agent Stack 48** (Track 02: Tools & Toolkits for AI Agents), Dec 11–13, 2026.
> 🚧 Work in progress during the 48-hour build window. This README is completed by the end of the event.

## Built during the event

- **Design documents** (architecture, demo script, test-case tables) were prepared before the event.
- **All code in this repository was written during the official build window**, which started Dec 11, 2026 at 16:00 UTC. The commit history shows this.
- **AI-assisted development:** the code was written with AI assistance (Claude Code). See the AI-use disclosure below.

## AI-use disclosure

This project was built by a solo developer working with Claude Code as an AI pair programmer. The developer reviewed and directed all work.

## License

[MIT](LICENSE)
