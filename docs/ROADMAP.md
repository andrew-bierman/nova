# Nova go-live roadmap

The working sequence is the macOS app and its bundled Safari extension, followed by an internal TestFlight build. Andrew owns confirmation of the first platform, tester group, and public release. The December 6, 2026, 8 a.m. Mountain Time target passed with native CI, release-source qualification, and Apple account gates still open. Andrew owns the revised date. [Release runbook](RELEASING.md)

## Baseline and shipped scope

The launch inventory was captured at 07:05:44 UTC on December 7, 2026, from clean `origin/main` at `343da4f8ac18b1b2d7f171f3294eb2c49f166ecb`. The private inventory covered the tracked project and docs, GitHub issues, PR checks, milestones, releases and tags, and Nova rig work. It found two open GitHub issues, one open PR, and zero milestones, releases or tags. The repo had a README and privacy policy. This roadmap establishes the canonical location for launch status. [Baseline tree](https://github.com/andrew-bierman/nova/tree/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb) · [Issues](https://github.com/andrew-bierman/nova/issues) · [Milestones](https://github.com/andrew-bierman/nova/milestones) · [Releases](https://github.com/andrew-bierman/nova/releases) · [Tags](https://github.com/andrew-bierman/nova/tags)

- The repository ships a SwiftUI macOS host and a Safari extension with a new tab page, web and AI search, favorites, collections, history, and page summarization. The README describes the Mac App Store as coming soon and iOS as future work. [README at baseline](https://github.com/andrew-bierman/nova/blob/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb/README.md) · [Extension manifest at baseline](https://github.com/andrew-bierman/nova/blob/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb/Shared%20%28Extension%29/Resources/manifest.json)
- PR #42 merged Perplexity Agent API search at the baseline SHA. The four portable search and summary tests passed there. [Merged PR #42](https://github.com/andrew-bierman/nova/pull/42) · [Portable suite](https://github.com/andrew-bierman/nova/blob/343da4f8ac18b1b2d7f171f3294eb2c49f166ecb/Tests/agent-search.test.mjs)

## December 15 launch review

[PR #45](https://github.com/andrew-bierman/nova/pull/45) established the release runbook and maintainer notes. [PR #41](https://github.com/andrew-bierman/nova/pull/41) restored PageSummary identity and native test membership. [#49](https://github.com/andrew-bierman/nova/pull/49) covers Collection and Favorite IDs, [#47](https://github.com/andrew-bierman/nova/pull/47) covers API-key rotation, and [#50](https://github.com/andrew-bierman/nova/pull/50) provides a framed Mac setup capture. Issues #1 and #16 are closed. Draft #48 overlaps #49. Review any remaining unique assertions before disposition.

1. **Restore native CI evidence.** Verify a private self-hosted runner actually runs the Mac tests on the candidate SHA. Drafts #51 and #52 are pending. An iPhone journey and skipped jobs cannot establish Mac readiness.
2. **Check the Safari toolbar** (nv-0ju8c). Use dummy credentials and confirm that messages and provider content stay out of logs. Keep console captures private.
3. **Support saved summaries** (nv-kambp). Document how to save, reopen and delete a specific summary across relaunch. The model round trip alone cannot prove this flow.
4. **Qualify one Mac build** (nv-u62us). After Andrew confirms scope, record the SHA, green CI, all native and portable tests, Release build, embedded extension and development-signed Safari smoke following the [runbook](RELEASING.md). Include the same-session key change check.
5. **Distribute only with Andrew’s authorization.** Verify the account, signing, archive and tester group. Record processing, installation and Safari smoke on that exact TestFlight build. Public release needs a further decision after review.
