# `ai-loop-workflows`

**GitHub Projects v2（カンバン）× GitHub Actions × GitHub App × Claude Code（Keyless OIDC）による自律型ループエンジニアリング共通ワークフロー基盤**

`ai-loop-workflows` は、人間と AI エージェントがカンバンを介して協調し、**`Ready` から `Release` までのステータス進行・実装・受け入れ条件チェック・品質検証・実差分監査・`Request changes` 自動手直し・競合自動リベース＆マージ・リリース疎通検証・次期改善タネ探索を AI Bot が自動実行し、人の判断が必要な事象はすべて `Wait` へエスカレーションする** Reusable Workflows（再利用可能ワークフロー）＆ TypeScript エンジンです。

カンバンボード情報・実行コマンド・保護パス・レビュアーなどのプロダクト固有ルールはすべて呼び出し元（プロダクト側リポジトリ）の `.github/ai-loop.config.json` に集約されており、本リポジトリ自体は特定プロダクトや特定テナントに一切依存しない汎用基盤として動作します。

---

## 目次

1. [全体構成・リポジトリ／Organization 間の関係](#1-全体構成リポジトリorganization-間の関係)
2. [開発の概要・設計原則と主要仕様](#2-開発の概要設計原則と主要仕様)
3. [カンバン 7 ステータス定義と状態遷移フロー](#3-カンバン-7-ステータス定義と状態遷移フロー)
4. [安全性を担保する「3×3 リスク判定マトリクス ＆ 2段階ガードレール」](#4-安全性を担保する33-リスク判定マトリクス--2段階ガードレール)
5. [内部アーキテクチャ・ディレクトリ構成（TypeScript 6層設計）](#5-内部アーキテクチャディレクトリ構成typescript-6層設計)
6. [プロダクトリポジトリへの導入手順書（ゼロからの完全ガイド）](#6-プロダクトリポジトリへの導入手順書ゼロからの完全ガイド)
7. [`.github/ai-loop.config.json` 設定リファレンス](#7-githubai-loopconfigjson-設定リファレンス)
8. [本リポジトリ自体の開発・検証コマンド](#8-本リポジトリ自体の開発検証コマンド)
9. [ライセンス (License)](#9-ライセンス-license)

---

## 1. 全体構成・リポジトリ／Organization 間の関係

本システムは、**「共通ワークフロー基盤リポジトリ（Public）」** と **「各プロダクトリポジトリ（Private / Public）」** を明確に分離して運用するマルチリポジトリ（およびマルチ Organization）構成を前提としています。

```mermaid
flowchart LR
    Human["👤 Developer"]

    subgraph ProductOrg["Product Org"]
        Repo["📦 Product Repo"]
        Board["📋 Projects v2"]
        Bot["🤖 GitHub App"]
    end

    subgraph EngineOrg["Workflow Org"]
        Engine["⚙️ ai-loop-workflows (Public)"]
    end

    subgraph Anthropic["Anthropic"]
        Claude["🧠 Claude OIDC"]
    end

    Human -->|"Issue / Review / Close"| Repo
    Human -.->|"Card Drag"| Board
    Repo -->|"workflow_call"| Engine
    Repo <-->|"PR / Labels"| Bot
    Bot <-->|"GraphQL"| Board
    Bot -.->|"Review Request"| Human
    Repo -->|"OIDC JWT"| Claude
```

### 各コンポーネントの責務と認証境界

| コンポーネント | 公開範囲・配置推奨 | 役割・保持するもの |
| :--- | :---: | :--- |
| **`ai-loop-workflows`（本リポジトリ）** | **Public**<br/>（基盤用 Org） | ワークフロー定義・TypeScript エンジン・プロンプト・テンプレートを保持。Public のため、**別 Organization の Private リポジトリからも追加トークンなしで `workflow_call` および `git clone` が可能**です。 |
| **プロダクトリポジトリ（呼び出し元）** | **Private / Public**<br/>（プロダクト用 Org） | `.github/workflows/*.yml`（呼び出しラッパー8本）と `.github/ai-loop.config.json` のみを配置。アプリケーションコードと AI ループ設定を同一リポジトリでバージョン管理します。 |
| **GitHub Projects v2（カンバン）** | **Organization 所有** | プロダクト側 Organization 配下に作成し、プロダクトリポジトリとリンクします。Organization 所有にすることで、個人の PAT を使わず **GitHub App の `Organization Projects` 権限のみ**で自動更新できます。 |
| **GitHub App（`<app>[bot]`）** | **プロダクト用 Org 所有** | 各ジョブ開始時に `actions/create-github-app-token@v2` で **1時間有効（ジョブ終了時即時失効）の短命トークン**を発行。PR 作成・コミット・コメント・ラベル変更・自動マージすべてが `<app>[bot]` 名義で記録されるため、**人間自身が PR を `Approve` 可能**になります。 |
| **Anthropic OIDC 連携** | **Anthropic Console** | GitHub Actions が発行する OIDC トークン（`sub = repo:<org>@<org_id>/<repo>@<repo_id>:*`）を検証して Claude Code CLI 用の一時認証情報を生成。固定の `ANTHROPIC_API_KEY` 管理・ローテーションが不要です。 |

---

## 2. 開発の概要・設計原則と主要仕様

1. **AI 自動実装の対象は `AI` タグ（ラベル）付き Issue のみに限定**
   - 人間自身が実装する通常の Issue と明確に区別するため、**`AI` ラベル（`aiLabel`、デフォルト `"AI"`）が付与された Issue のみ** AI 自動実装・自動マージの対象になります。`AI` ラベルがない Issue は、どのステータスへ移動しても AI は一切介入しません（カンバン同期のみ動作します）。
2. **人間は「意思決定（`AI` + `Ready` 着手承認・PR `Approve`・最終 `Done` 判断）」のみを担う**
   - `Backlog` → `Ready`（着手承認）と `Release` → `Done`（最終完了判断・Issue Close）は人間がオーナーシップを持ち、AI が自動進行する範囲は **`Ready` → `InProgress` → `InReview` → `Release`（および異常時の `Wait` 退避）** に厳格に制限されています。
3. **リアルタイム「ラベル → カンバン」同期 ＆ カンバン直接ドラッグ時の逆同期・乖離補正（単一 `status:*` 排他制御）**
   - 「誰が・いつ・どのステータスに変更したか」を GitHub Issue のタイムライン上に証跡として残すため、通常はラベル操作（または Issue Close）を起点としてカンバンへリアルタイム同期します。
   - あわせて定期バッチ／手動実行（`kanban-reconcile.yml`）により、**カンバン上で直接ドラッグ移動されたカードのステータス乖離を自動検知し、`board.reconcileMode`（`board-wins`：カンバン→ラベル逆同期 / `label-wins`：ラベルを正としてカンバン位置補正 / `latest-wins`：更新時刻が新しい方を採用）に従ってべき等に整合**させます。
   - **単一 `status:*` ラベル保証**: 既存の `status:*` ラベルを外さずに新しい `status:*` ラベルを追加した場合でも、Issue イベント履歴の時系列順（`labeled` イベントID）から**後から付けたラベルを自動判定し、古い `status:*` ラベルを即時削除**して1つだけに切り替えます（`impact:*` / `severity:*` も同様に1つへ排他制御されます）。
   - Issue を **Close** した場合は自動的に `status:done` へ切り替わり、カンバンも `Done` カラムへ移動します。
4. **PR 作成・手直し時の受け入れ条件チェック自動更新 ＆ Issue 最上部への `## Pull Request` リンク自動挿入**
   - AI が実装ブランチ（`ai/issue-<番号>`）から Pull Request を作成・更新すると、実コード差分と品質ゲート通過結果をもとに Issue 本文の受け入れ条件チェックリスト（`- [ ]` → `- [x]`）を自動検収・更新し、さらに Issue 本文の**最上部**へ `## Pull Request` セクションと PR URL リンクをべき等に挿入します。
5. **PR `Request changes` 自動手直しループ ＆ 並行 PR コンフリクト自動リベース**
   - 人間が PR に **`Request changes`（変更要求）** を送信すると、全体コメントとファイル・行単位のインライン指摘を読み取り、最大 `guardrails.maxReviewIterations` 回（デフォルト 3回）まで `InProgress` → 修正 Push → レビュアー再依頼 → `InReview`（関門②再監査）を自動で回します。
   - 複数 PR を並行運用していて **Approve** 時にベースブランチ遅れや競合が発生した場合も、直列化実行のうえ最新ベースブランチへの自動リベース（および非保護パスの競合解消）＋品質ゲート・ガードレール再検証を行い、解消不能時は理由と競合ファイルを明記して安全に `Wait` へ退避します。
6. **Issue コメント欄での人間の補足指示・`Wait` 回答のプロンプト自動引き継ぎ**
   - `Wait` 退避時の確認事項に対する人間のコメント回答や追記指示を（Bot の自動ステータス通知を除いて）時系列で自動抽出し、事前調査・実装・検収・関門②監査・PR 手直しの全プロンプトへ引き継ぎます。Issue 本文を直接書き直さなくてもコメント返信＋`status:ready` 再付与だけでスムーズに再開できます。
7. **全体書き換え型 Linter（Biome / Prettier 等）の既存未整形差分の自動除外**
   - 実装・手直し開始前にベースブランチ上で `commands.lint` を一度実行して既存の未整形差分をスナップショットし、Claude が編集していない無関係なファイルのフォーマット差分はコミット前に自動復元します。これにより無関係な保護パス（設定ファイル等）の巻き込みによるガードレール誤検知を防ぎます。
8. **GitHub REST / GraphQL API の指数バックオフ自動リトライ**
   - GitHub API の一時的エラー（HTTP `408`/`429`/`500`/`502`/`503`/`504`、`403` セカンダリレート制限、ネットワーク切断、および HTTP 200 で返る GraphQL 一時内部エラー）に対し、`Retry-After` ヘッダ考慮の指数バックオフ＋ジッターで自動リトライを行います。

---

## 3. カンバン 7 ステータス定義と状態遷移フロー

```mermaid
flowchart LR
    B["Backlog"] -->|"👤 AI + status:ready / ドラッグ"| RD["Ready"]
    RD -->|"🤖 AI領域"| IP["InProgress"]
    IP -->|"🤖 PR作成 / 修正Push"| IR["InReview"]
    IR -->|"👤 Request changes"| IP
    IR -->|"👤 Approve"| REL["Release"]
    REL -->|"👤 Close"| DN["Done"]
    REL -.->|"↺ 次Issue起票"| B

    B -.->|"⚠️ 要判断"| W["Wait"]
    RD -.->|"⚠️ 人間領域"| W
    IP -.->|"⚠️ 失敗"| W
    IR -.->|"🛑 違反 / 手直し上限 / 競合解消不可"| W
    REL -.->|"❌ 疎通失敗"| W
    W -.->|"👤 コメント回答 + status:ready"| RD
```

### 各ステータスの役割分担と起動ワークフロー

| ステータス | 遷移主体 | トリガー / 条件 | 実行される処理（対応ワークフロー） |
| :--- | :---: | :--- | :--- |
| **`Backlog`** | 👤 人間 / 🤖 ループ | `issues: [opened]` | コードベースを Read-Only 調査し、実装仕様・受け入れ条件・初期 `Impact`/`Severity` を Issue 本文へ追記する（`spec-writer.yml`）。要判断事項があれば `Wait` へ移動。 |
| **`Ready`** | 👤 **人間** | **`AI`** + `status:ready` 付与 | **`AI` タグ付き Issue のみ** AI 自動実装が起動し、3×3 リスク判定マトリクスを検証する（`implementer.yml`）。`AI` タグなし Issue はカンバン同期のみ行い AI 実装はスキップ。 |
| **`InProgress`** | 🤖 **AI** | `Ready` 着手時 / PR **Request changes** 時 | AI がステータスを `InProgress` に更新し、作業ブランチ `ai/issue-<N>` で実装（またはレビュー指摘の手直し修正）＋品質ゲート（`lint` / `typecheck` / `build` / `test`）を実行する（`implementer.yml` / `revise-pr.yml`）。 |
| **`InReview`** | 🤖 **AI** | PR 作成・更新時 (`pull_request`) | PR 作成（または修正 Push・再レビュー依頼）・Reviewer 自動指定・**Issue の実装仕様／受け入れ条件チェックリスト検収更新**・Issue 最上部への PR リンク挿入を行い `InReview` へ移動。続けて実差分ガードレール＋AI 監査を実行し、**監査結果を Issue 側に記録**したうえで合格なら PR に `auto-release:eligible` を付与（`review-gate.yml`）。人間が **Request changes** を送信した場合は最大 `maxReviewIterations` 回まで `InProgress` へ戻って自動手直しを実行。 |
| **`Release`** | 🤖 **AI（終点）** | 人間の PR **Approve** 時 | `auto-release:eligible` の PR を自動 Squash Merge して `Release` へ移動（`approve-release.yml`）。並行 PR マージによるコンフリクト発生時は最新ベースブランチへの自動リベース＋品質ゲート・ガードレール再検証を行い、自動解消不可時は理由を明示して `Wait` へ退避。マージ後の push でスモーク検証＋次の低リスク改善タネ Issue 起票を実行（`deploy-and-loop.yml`）。 |
| **`Wait`** | 🤖 **AI 退避** | 要判断・異常検知時 / `status:wait` 付与 | 仕様不明確、人間判定リスク領域、品質ゲート失敗、保護パス変更・行数超過、レビュー手直し上限（`maxReviewIterations`）超過、自動解消不能なマージコンフリクト、疎通失敗時に自動退避し、判断依頼コメントを投稿する。人間が Issue コメント欄で方針を回答（または本文編集）して `status:ready` を付け直せば、コメント文脈を引き継いで自動再開。 |
| **`Done`** | 👤 **人間** | Issue **Close** または `status:done` 付与 | `Release` 検証レポートを人間が確認して Issue を Close（または `status:done` 付与）すると、古いステータスラベルが削除されカンバンも自動で `Done` へ移動する（`kanban-sync.yml`）。 |

> [!NOTE]
> **起票方法（2通り）と `Ready` 移行時の順序**:
> - **タイトル（＋簡単なメモ）だけで起票する場合**: `Blank issue` でステータスラベルを付けずに起票し、まず **`Backlog` での事前調査（仕様書追記・初期 `Impact`/`Severity` ラベル付与）が完了したことを確認してから `AI` + `status:ready` を付与**してください（起票と同時に `status:ready` を付けると、事前調査と実装判定が競合し `Wait` または `Backlog` で停止します）。
> - **人間が最初から仕様を記述する場合**: 同梱の Issue テンプレート（`.github/ISSUE_TEMPLATE/task-spec.md`、`<!-- ai-spec-generated -->` マーカー入り5章構成）を選択して起票すると、AI による仕様書の自動上書きをスキップして人間記述の仕様をそのまま保持します。

---

## 4. 安全性を担保する「3×3 リスク判定マトリクス ＆ 2段階ガードレール」

以下の 3×3 リスク判定マトリクスおよび関門①・関門②の各チェック項目はすべて、呼び出し元プロダクトの **`.github/ai-loop.config.json`（`guardrails` セクション）** でプロダクトのフェーズ・用途に合わせて自由にカスタマイズ（緩和・厳格化・個別無効化）できます。

### Impact × Severity 判定マトリクス（デフォルト設定・`guardrails.riskMatrix` で変更可）

| Impact ＼ Severity | **Low** | **Medium** | **High** |
| :---: | :---: | :---: | :---: |
| **Low** | 🤖 **AI (`true`)** | 🤖 **AI (`true`)** | 👤 **人間（`Wait` / `false`）** |
| **Medium** | 🤖 **AI (`true`)** | 👤 **人間（`Wait` / `false`）** | 👤 **人間（`Wait` / `false`）** |
| **High** | 👤 **人間（`Wait` / `false`）** | 👤 **人間（`Wait` / `false`）** | 👤 **人間（`Wait` / `false`）** |

* **関門①：実装着手前ゲート（`implement.ts` / `guardrails.gate1`）**
  * `AI` タグ付きで `Ready` に移動された Issue が `guardrails.riskMatrix` で `true` に設定されたセル（デフォルトは `Low × Low` / `Low × Medium` / `Medium × Low`）でない場合、自動実装を行わず即座に `Wait` へ移動します。
  * プロトタイプ開発等で事前リスクブロックを無効化したい場合は `guardrails.gate1.enabled: false`、ラベル未付与時も許容したい場合は `guardrails.gate1.requireRiskLabels: false` で制御できます。
* **関門②：実装後・実差分ゲート（`diff-guardrail-policy.ts` + `evaluate-gate.ts` / `guardrails.gate2`）**
  * 実装後の実コード差分の再評価で `guardrails.riskMatrix` の許容外（`false`）に引き上げられた場合（`gate2.checkRiskMatrix`）、仕様逸脱と判定された場合（`gate2.checkSpecAlignment`）、または以下の**機械的ハード制約**に1つでも違反した場合、強制的に `auto-release:blocked` を付与して Issue を **`Wait`** へ移動します（`guardrails.gate2.enabled: false` で関門②の差分・リスク監査自体をスキップすることも可能）：
    1. **保護パス（`protectedGlobs`）の変更**: `.proto` スキーマ、DB マイグレーション、認証・認可基盤、Dockerfile、`.github/**` ワークフロー定義、`package.json` / ロックファイル等（空配列 `[]` で無効化可）
    2. **変更規模の上限超過**: 変更ファイル数 `> maxChangedFiles`（デフォルト 12、`null` または `0` で上限解除）または変更総行数 `> maxChangedLines`（デフォルト 300行、`null` または `0` で上限解除）
    3. **既存テストの削除**: テストファイルの削除、または既存 `it()` / `test()` ケース数の減少（`forbidTestDeletion: true`、`false` で無効化可）

---

## 5. 内部アーキテクチャ・ディレクトリ構成（TypeScript 6層設計）

Node.js 24 ネイティブ TypeScript 実行（`--experimental-strip-types`）に準拠しており、Actions ランナー上でトランスパイル待ち時間ゼロで直接 `.ts` モジュールを実行します。

```text
ai-loop-workflows/
├── .github/workflows/                       # [1. Workflow Layer] Reusable Workflows (全8本)
│   ├── reusable-kanban-sync.yml             # Label / Issue Close -> 単一ラベル排他制御 & カンバン同期
│   ├── reusable-kanban-reconcile.yml        # Board <-> Label: カンバンドラッグ移動の逆同期・定期乖離補正
│   ├── reusable-spec-writer.yml             # Backlog: 事前調査・仕様策定 (要判断時は Wait)
│   ├── reusable-implementer.yml             # Ready -> InProgress -> InReview (非AI領域・失敗時は Wait)
│   ├── reusable-review-gate.yml             # InReview: 品質ゲート・実差分監査 (違反時は Wait)
│   ├── reusable-revise-pr.yml               # InReview -> InProgress -> InReview: Request changes 自動手直し
│   ├── reusable-approve-release.yml         # InReview -> Release: 人間 Approve による自動 Squash Merge
│   └── reusable-deploy-and-loop.yml         # Release: 疎通検証 & 次期改善タネ Issue 起票 (失敗時は Wait)
│
├── src/
│   ├── types/domain.ts                      # 全レイヤー共通のドメイン型・7ステータス定義
│   ├── stages/                              # [2. Stage UseCases] 各フェーズ進行ユースケース
│   │   ├── sync-kanban.ts
│   │   ├── reconcile-kanban.ts
│   │   ├── write-spec.ts
│   │   ├── implement.ts
│   │   ├── evaluate-gate.ts
│   │   ├── revise-pr.ts
│   │   ├── promote-release.ts
│   │   └── deploy-and-discover.ts
│   ├── policies/                            # [3. Policy Layer] 副作用ゼロの純粋判定関数 (単体テスト対象)
│   │   ├── risk-policy.ts                   # 3×3 リスク判定・手直し判定・競合判定・コメント整形・乖離判定
│   │   └── diff-guardrail-policy.ts         # 保護パス glob・変更行数・テスト減少の機械的判定
│   └── core/                                # [4. Core Adapter Layer] 外部I/O・実行基盤アダプタ
│       ├── constants.ts                     # ラベル・マーカー・プロンプト上限・API/CLI 規定値の一元定数定義
│       ├── config-loader.ts                 # .github/ai-loop.config.json 読み込み & デフォルト補完
│       ├── template-engine.ts               # プロンプト・Markdown テンプレート展開 & チェックリスト検収更新
│       ├── oidc-auth.ts                     # GitHub OIDC Workload Identity トークン取得・プロファイル生成
│       ├── claude-runner.ts                 # Claude Code CLI 実行ラッパー & JSON レスポンス抽出
│       ├── github-client.ts                 # GitHub REST / GraphQL (自動リトライ付)・排他ラベル・カンバン操作
│       ├── shell-runner.ts                  # パッケージマネージャ初期化・品質ゲート実行
│       └── paths.ts
│
├── prompts/                                 # [5. Prompt Layer] Claude Code 指示プロンプト (全7本)
│   ├── spec-writer.md                       # Backlog: コードベース調査 & 5章構成仕様策定プロンプト
│   ├── implementer.md                       # InProgress: 仕様書 + Issue コメント反映による自動実装プロンプト
│   ├── acceptance-checker.md                # InProgress -> InReview: 受け入れ条件チェックリスト検収プロンプト
│   ├── review-judge.md                      # InReview: 関門② 実差分リスク & 仕様整合監査プロンプト
│   ├── pr-reviser.md                        # Request changes: インライン指摘 + 全体コメント手直しプロンプト
│   ├── conflict-resolver.md                 # Approve 競合時: 非保護パスのマージコンフリクト解消プロンプト
│   └── issue-discoverer.md                  # Release 後: 次期改善タネ Issue 探索プロンプト
│
├── templates/                               # [6. Templates Layer] ドメイン別に整理された全テンプレート群
│   ├── github/                              # GitHub 自動生成ドキュメントドメイン
│   │   ├── issue/
│   │   │   ├── spec-body.md                 # Issue 仕様書本文テンプレート (5章構成)
│   │   │   └── review-gate-comment.md       # Issue 関門②実差分監査レポートテンプレート
│   │   └── pull-request/
│   │       └── body.md                      # PR 本文テンプレート
│   └── caller-repo/                         # 呼び出し元プロダクトリポジトリ導入スタータードメイン
│       ├── .github/ISSUE_TEMPLATE/          # GitHub Issue 起票用テンプレート (task-spec.md / config.yml)
│       ├── .github/ai-loop.config.json      # ボード・品質ゲート・保護パス・レビュアー設定テンプレート
│       ├── .github/workflows/*.yml          # 呼び出し側 GitHub Actions ワークフロー一式 (8本)
│       ├── .github/scripts/setup-board.sh   # カンバン（Projects v2）自動作成・7ステータス色設定スクリプト
│       ├── .github/scripts/setup-labels.sh  # 必須ラベル（全18個）一括作成スクリプト
│       ├── .github/scripts/smoke-test.sh    # リリース後スモーク検証スクリプトのひな形
│       └── CLAUDE.md                        # プロダクト側の Claude Code 開発規約テンプレート
├── actions/                                 # 単体利用も可能な Composite Actions (guardrail-check / project-sync)
└── tests/                                   # 単体テストスイート (`node --test`)
```

---

## 6. プロダクトリポジトリへの導入手順書（ゼロからの完全ガイド）

新規プロダクトリポジトリ（`<product-org>/<product-repo>`）へ AI ループを導入する際は、以下の **Step 1 〜 Step 7** を順番に実施します。

> [!TIP]
> **推奨構成**: プロダクトリポジトリとカンバンは **GitHub Organization（無料 Free プラン可）** 配下に配置することを推奨します。Organization 配下であれば GitHub App に `Organization Projects` 権限を付与できるため、**個人の PAT（Personal Access Token）を一切発行せずに運用**できます（※個人アカウント配下で運用する場合の代替手順は末尾の補足をご参照ください）。

---

### Step 1. Organization の Actions 権限確認とスターターテンプレートのコピー

1. プロダクト側 Organization の **Organization Settings > Actions > General**（`https://github.com/organizations/<product-org>/settings/actions`）を開き、外部 Organization（`mamepon-developers/ai-loop-workflows`）の Reusable Workflows を実行できるよう **Allow all actions and reusable workflows** が選択されていることを確認します。
2. 本リポジトリの [`templates/caller-repo/`](./templates/caller-repo) 配下を対象プロダクトリポジトリのルートへコピーし、スクリプトに実行権限を付与します：

```bash
cp -R path/to/ai-loop-workflows/templates/caller-repo/. /path/to/your-product-repo/
chmod +x /path/to/your-product-repo/.github/scripts/*.sh
```

コピーされるファイル一式：
- `.github/workflows/kanban-sync.yml`（ラベル変更・Issue Close 時の排他制御＆カンバンリアルタイム同期）
- `.github/workflows/kanban-reconcile.yml`（カンバン直接ドラッグ時の逆同期・定期乖離検知＆補正）
- `.github/workflows/spec-writer.yml`（Issue 起票時の仕様書自動執筆）
- `.github/workflows/implementer.yml`（`AI` + `status:ready` 付与時の自動実装・PR作成）
- `.github/workflows/review-gate.yml`（`ai/issue-*` PR 作成・更新時の実差分ガードレール＆AI監査）
- `.github/workflows/revise-pr.yml`（人間の PR `Request changes` 時の自動手直し・再レビュー依頼）
- `.github/workflows/approve-release.yml`（人間の PR Approve 時の自動リベース・競合解消・Squash Merge ＆ `Release` 遷移）
- `.github/workflows/deploy-and-loop.yml`（デフォルトブランチ push 時のスモーク検証＆次期タネ Issue 起票）
- `.github/ISSUE_TEMPLATE/{task-spec.md,config.yml}`（5章構成の AI ループタスク仕様書テンプレート）
- `.github/ai-loop.config.json` / `.github/scripts/{setup-board.sh,setup-labels.sh,smoke-test.sh}` / `CLAUDE.md`

> [!NOTE]
> **デフォルトブランチ名が `develop` 以外（`main` 等）の場合**:
> `templates/caller-repo/.github/workflows/deploy-and-loop.yml` の `on.push.branches: [develop]` を、対象プロダクトのデフォルトブランチ名（例: `[main]`）に変更してください。また、独自に fork した `ai-loop-workflows` を参照する場合は各 `.github/workflows/*.yml` の `uses:` と `orchestrator-repo:` を書き換えてください。

---

### Step 2. プロダクト固有設定（3ファイル）の調整

1. **`.github/ai-loop.config.json`**（各キーの詳細は [7. 設定リファレンス](#7-githubai-loopconfigjson-設定リファレンス) を参照）
   - `board.owner`: プロダクト側 Organization 名（例: `"<product-org>"`）
   - `packageManager` / `nodeVersion` / `commands`: プロダクトの `install` / `lint` / `typecheck` / `build` / `test` / `smokeTest` コマンドを設定
   - `guardrails.protectedGlobs`: AI に絶対変更させたくないパス（DB マイグレーション、認証基盤、スキーマ定義、`.github/**`、ロックファイル等）を列挙
   - `reviewers`: Bot が作成した PR のレビュー依頼先となる人間の GitHub ユーザー名配列（例: `["your-username"]`）
   - `loop.focusAreas`: リリース後に AI が次の改善タネ（単体テスト拡充・エッジケース防御等）を探索する対象ディレクトリ配列
2. **`CLAUDE.md`**
   - アーキテクチャ方針、ディレクトリ責務、コーディング規約、テスト方針など Claude Code が実装・レビュー時に遵守すべき規約を記載します。
3. **`.github/scripts/smoke-test.sh`**
   - リリース後のヘルスチェック処理（Docker コンテナ起動確認、HTTP `/health` や gRPC ヘルスチェック等）を記述します（非ゼロ終了コードで失敗すると自動で対象 Issue が `Wait` に退避し人間へ通知されます）。

---

### Step 3. 必須ラベル（全18個）とカンバン（Projects v2）の初期構築

ローカル環境で `gh` CLI（`repo`・`project` スコープで認証済み）を使い、以下2つのスクリプトを1回ずつ実行します：

```bash
cd /path/to/your-product-repo

# 1. 必須ラベル（全18個）の一括作成・カラー設定
bash .github/scripts/setup-labels.sh <product-org>/<product-repo>

# 2. Organization Projects v2 カンバンの作成・リポジトリリンク・7ステータス色設定
bash .github/scripts/setup-board.sh <product-org>/<product-repo>
```

* `setup-board.sh` 完了時に出力される `projectNumber`（例: `1`）を `.github/ai-loop.config.json` の `"board.projectNumber"` に記載します（すでに記載済みの番号があればそのボードが更新されます）。
* 作成されたカンバンの Web UI（`https://github.com/orgs/<product-org>/projects/<N>`）を開き、以下を確認・保存しておくと視認性が高まります：
  1. レイアウトを **Board** ビューにする（テーブル形式で作られた場合は View 切り替えで `Board` を選択）
  2. ビューの **Fields** メニューから **`Labels`・`Impact`・`Severity`** を ON にし、右上の **Save** でビューを保存する

<details>
<summary>📋 <code>setup-labels.sh</code> で登録される全 18 ラベル一覧（クリックで展開）</summary>

| カテゴリ | ラベル名 | カラー | 用途 |
| :--- | :--- | :---: | :--- |
| **AI 対象制御** | `AI` | `#7057ff` | AI 自動実装・自動マージの対象タスクであることを示すゲートラベル |
| **ステータス（排他）** | `status:backlog` | `#cfd3d7` | カンバン `Backlog` (`Gray`) と同期 |
| | `status:ready` | `#0969da` | カンバン `Ready` (`Blue`) と同期（`AI` 併用時に実装起動） |
| | `status:inprogress` | `#1a7f37` | カンバン `InProgress` (`Green`) と同期 |
| | `status:inreview` | `#fbca04` | カンバン `InReview` (`Yellow`) と同期 |
| | `status:release` | `#8250df` | カンバン `Release` (`Purple`) と同期 |
| | `status:wait` | `#cf222e` | カンバン `Wait` (`Red`) と同期 |
| | `status:done` | `#f778ba` | カンバン `Done` (`Pink`) と同期 |
| **影響度（排他）** | `impact:low` / `medium` / `high` | 緑/黄/赤系 | システム影響度（カンバン `Impact` と同期） |
| **深刻度（排他）** | `severity:low` / `medium` / `high` | 青/黄/赤系 | ビジネス・機能深刻度（カンバン `Severity` と同期） |
| **PR 監査結果** | `auto-release:eligible` | `#0e8a16` | 実差分監査合格（人間の Approve で自動マージ許可） |
| | `auto-release:blocked` | `#d93f0b` | ガードレール違反または中〜高リスク（自動マージ抑止） |
| **補助証跡** | `ai-discovered` | `#0052cc` | リリース後の自律ループで AI が起票した改善タネ Issue |
| | `human-decision-required` | `#b60205` | 仕様策定時に人間の意思決定が必要と判定された Issue |

</details>

---

### Step 4. GitHub App（実行用 Bot）の発行とインストール

個人のアカウント名義と分離し、短命トークンでセキュアに動作させるための GitHub App をプロダクト側 Organization に作成します。

1. `https://github.com/organizations/<product-org>/settings/apps/new`（**Organization Settings > Developer settings > GitHub Apps > New GitHub App**）を開きます。
2. 以下の設定で作成します：
   - **GitHub App name**: グローバルで一意な任意の名前（例: `<product>-ai-loop` → PR 等では `<product>-ai-loop[bot]` と表示）
   - **Homepage URL**: `https://github.com/<product-org>/<product-repo>`
   - **Webhook**: **`Active` のチェックを外す**（イベント購読は GitHub Actions 側で行うため不要）
   - **Repository permissions**:
     - `Contents`: **Read and write**（作業ブランチ Push・自動リベース・PR Squash Merge 用）
     - `Issues`: **Read and write**（仕様書追記・チェックリスト検収・PR リンク挿入・関門②監査レポート記録・排他ラベル更新用）
     - `Pull requests`: **Read and write**（PR 作成・レビューコメント取得・レビュアー指定＆再依頼・監査ラベル付与・自動マージ用）
     - `Metadata`: **Read-only**（自動選択）
   - **Organization permissions**:
     - `Projects`: **Read and write**（Organization カンバンのカード追加・フィールド更新用）
   - **Where can this GitHub App be installed?**: `Only on this account`
3. 作成後の App 管理画面で以下を実施します：
   - 画面上部に表示される **`App ID`**（数値）を控えます。
   - 画面下部の **Private keys > Generate a private key** を押し、ダウンロードされた `.pem` ファイルを保管します。
   - 左メニューの **Install App** を開き、`<product-org>` にインストールします（`All repositories` または対象 `<product-repo>` を選択）。

---

### Step 5. Anthropic OIDC Workload Identity Federation（API キーレス認証）の設定

固定の `ANTHROPIC_API_KEY` を発行せず、GitHub Actions の OIDC トークンで Claude Code を認証する設定を行います。

1. **GitHub 側の数値 ID（`<org_id>` と `<repo_id>`）を確認する**
   GitHub Actions が発行する OIDC `sub` クレームには「Organization の数値 ID」と「リポジトリの数値 ID」が含まれます。以下のコマンドで確認します：

   ```bash
   gh api orgs/<product-org> --jq '{login, id}'
   gh api repos/<product-org>/<product-repo> --jq '{full_name, id}'
   ```

   取得した `<product-org>` の数値 `id`（例: `*********`）と `<product-repo>` の数値 `id`（例: `**********`）を使い、以下の形式でサブジェクトパターンを指定します：

   ```text
   repo:<product-org>@*********/<product-repo>@**********:*
   ```

   > [!IMPORTANT]
   > 後からリポジトリを別 Organization へ Transfer（移管）した場合、`<repo_id>` は変わりませんが `<product-org>@<org_id>` の部分が変わるため、移管時は Anthropic 側の **Subject Pattern** と **Claim Conditions（`repository` / `repository_owner`）** の両方を必ず更新してください。

2. **Anthropic Console 側で Federation Rule を構成する**
   - Anthropic Console（`https://platform.claude.com/keys/workload-identity`）で対象 **Workspace** と **Service Account** を用意し、Workload Identity Federation Rule を作成します：
     - **Issuer URL**: `https://token.actions.githubusercontent.com`
     - **Audience**: `https://api.anthropic.com`
     - **Subject Pattern**: 上記で確認した `repo:<product-org>@<org_id>/<product-repo>@<repo_id>:*`
     - **Claim Conditions（設定する場合）**: `repository = "<product-org>/<product-repo>"` / `repository_owner = "<product-org>"`（※移管・リネーム時はここも合わせて更新が必要です）
   - 以下の4つの ID を控えます：
     - `ANTHROPIC_FEDERATION_RULE_ID` (`fdrl_************************`)
     - `ANTHROPIC_ORGANIZATION_ID` (`********-****-****-****-************`)
     - `ANTHROPIC_SERVICE_ACCOUNT_ID` (`svac_************************`)
     - `ANTHROPIC_WORKSPACE_ID` (`wrkspc_************************`)

---

### Step 6. リポジトリの Variables ＆ Secrets 登録

対象プロダクトリポジトリの **`https://github.com/<product-org>/<product-repo>/settings/secrets/actions`** を開き、以下を登録します。

> [!WARNING]
> **無料（Free）Organization プランでの重要な注意点**
> GitHub の無料 Organization プランでは、Organization レベルの「Organization secrets」は **Private リポジトリから読み取ることができません**。プロダクトリポジトリが Private の場合は、必ず対象リポジトリ内の **Repository secrets**（および **Repository variables**）に登録してください。

#### Repository variables（`Variables` タブ）

| 変数名 | 設定値の例 | 必須 | 説明 |
| :--- | :--- | :---: | :--- |
| `GH_APP_ID` | `*******` | ✅ | Step 4 で作成した GitHub App の数値 App ID |
| `ANTHROPIC_FEDERATION_RULE_ID` | `fdrl_************************` | ✅ | Step 5 の Anthropic Federation Rule ID |
| `ANTHROPIC_ORGANIZATION_ID` | `********-****-****-****-************` | ✅ | Anthropic Organization UUID |
| `ANTHROPIC_SERVICE_ACCOUNT_ID` | `svac_************************` | ✅ | Anthropic Service Account ID |
| `ANTHROPIC_WORKSPACE_ID` | `wrkspc_************************` | ✅ | Anthropic Workspace ID |

#### Repository secrets（`Secrets` タブ）

| シークレット名 | 内容 | 必須 | 説明 |
| :--- | :--- | :---: | :--- |
| `GH_APP_PRIVATE_KEY` | `-----BEGIN RSA PRIVATE KEY-----\n********` | ✅ | Step 4 でダウンロードした GitHub App `.pem` ファイルの全文 |
| `DEPLOY_SSH_HOST` / `USER` / `KEY` / `COMMAND` | `********` | 任意 | `deploy-and-loop` でリモート SSH デプロイも同時実行する場合のみ設定 |
| `PROJECT_PAT` | `ghp_************************` | 任意 | GitHub App を使わず PAT（`repo` + `project`）で動かす場合のみ設定 |
| `ANTHROPIC_API_KEY` | `sk-ant-************************` | 任意 | OIDC を使わず固定 API キーで動かす場合のみ設定 |

---

### Step 7. デフォルトブランチへのマージと初回動作確認（E2E テスト）

GitHub Actions の `issues` イベント等は、**ワークフローファイルがデフォルトブランチ（`develop` 等）にマージされてから**有効になります。

1. Step 1〜2 で追加・編集したファイルをプロダクトリポジトリのデフォルトブランチへ PR 経由でマージします。
2. **疎通テスト手順**:
   1. **仕様策定テスト（`Backlog`）**: 小規模なタスク（例：「〇〇ユーティリティの境界値単体テスト追加」）のタイトルだけで新規 Issue を作成します → `AI Spec Writer` が起動し、本文への仕様書追記・`status:backlog` 付与・カンバン `Backlog`（`Gray`）へのカード追加が自動で行われることを確認します。
   2. **自動実装・検収・差分監査テスト（`Ready` → `InProgress` → `InReview`）**: Issue の仕様を確認し、**`AI`** ラベルと **`status:ready`** ラベルを付与します → 即座に `status:backlog` が削除されて `Ready`（`Blue`）→ `InProgress`（`Green`）へ遷移し、Bot（`<app>[bot]`）による PR 作成・あなたへの Reviewer 指定・Issue の受け入れ条件 `[x]` 自動チェック＆最上部への `## Pull Request` リンク追加・`InReview`（`Yellow`）遷移・`AI Review Gate` による Issue 側への監査レポート記録と PR への `auto-release:eligible` ラベル付与まで自動で進むことを確認します。
   3. **レビュー手直しループテスト（任意：`Request changes` → `InProgress` → `InReview`）**: 作成された PR に対して軽微な修正を指示する **Request changes** レビューを送信します → `AI PR Reviser` が起動して一時的に `InProgress` へ戻り、修正コミット Push・あなたへの再レビュー依頼・`InReview` 復帰＆関門②再監査が自動で完了することを確認します。
   4. **承認リリース・自律ループテスト（`Release` → 次期 Issue 起票）**: PR の Files changed を確認し、**Approve** レビューを送信します → Bot が自動で Squash Merge（並行 PR との競合があれば自動リベース＆再検証後にマージ）し、Issue が `Release`（`Purple`）へ遷移してスモーク検証および次の改善タネ Issue 起票が走ることを確認します。
   5. **完了確認テスト（`Done`）**: 問題なければ Issue を **Close** します → 自動で `status:release` が削除されて `status:done` に切り替わり、カンバンが `Done`（`Pink`）へ移動することを確認します。

<details>
<summary>💡 補足：Organization を使わず「個人アカウント所有リポジトリ＋個人 Project v2」で導入する場合</summary>

GitHub の仕様上、個人アカウント所有の Projects v2（`users/<username>/projects/<N>`）には GitHub App の `Projects` 権限を付与できません。個人アカウント配下のまま Bot 名義で動かしたい場合は **マシンユーザー（自動化専用の別 GitHub アカウント）方式** を利用できます：

1. 自動化専用の GitHub アカウントを1つ作成し、対象リポジトリの **Collaborators** と個人 Project v2 の **Manage access（Write 権限）** に招待・承認する。
2. 専用アカウント側で `repo` と `project` スコープを持つ Personal Access Token (Classic) を発行する。
3. `GH_APP_ID` / `GH_APP_PRIVATE_KEY` の代わりに、Repository Secret **`PROJECT_PAT`** にそのトークンを登録する（ワークフロー側の書き換えは不要で自動的に `PROJECT_PAT` フォールバックで動作します）。

</details>

---

## 7. `.github/ai-loop.config.json` 設定リファレンス

```json
{
  "aiLabel": "AI",
  "board": {
    "owner": "<product-org>",
    "projectNumber": 1,
    "reconcileMode": "board-wins",
    "fields": {
      "status": "Status",
      "impact": "Impact",
      "severity": "Severity"
    },
    "statuses": {
      "backlog": "Backlog",
      "ready": "Ready",
      "inprogress": "InProgress",
      "inreview": "InReview",
      "release": "Release",
      "wait": "Wait",
      "done": "Done"
    }
  },
  "nodeVersion": "24",
  "packageManager": "pnpm@10.11.0",
  "commands": {
    "install": "pnpm install --frozen-lockfile",
    "lint": "pnpm lint",
    "typecheck": "pnpm typecheck",
    "build": "pnpm build",
    "test": "pnpm test",
    "smokeTest": "bash .github/scripts/smoke-test.sh"
  },
  "guardrails": {
    "riskMatrix": {
      "Low": { "Low": true, "Medium": true, "High": false },
      "Medium": { "Low": true, "Medium": false, "High": false },
      "High": { "Low": false, "Medium": false, "High": false }
    },
    "gate1": {
      "enabled": true,
      "requireRiskLabels": true
    },
    "gate2": {
      "enabled": true,
      "checkRiskMatrix": true,
      "checkSpecAlignment": true
    },
    "maxChangedFiles": 12,
    "maxChangedLines": 300,
    "maxReviewIterations": 3,
    "autoRebaseOnConflict": true,
    "protectedGlobs": [
      ".github/**",
      "**/Dockerfile",
      "migrations/**",
      "src/auth/**",
      "package.json",
      "pnpm-lock.yaml",
      "package-lock.json"
    ],
    "forbidTestDeletion": true
  },
  "reviewers": ["<your-github-username>"],
  "loop": {
    "enabled": true,
    "maxOpenAiBacklogIssues": 2,
    "focusAreas": ["src"]
  }
}
```

| キー | 型 / デフォルト | 説明 |
| :--- | :--- | :--- |
| `aiLabel` | `string` (`"AI"`) | AI 自動実装・自動マージの対象とするゲートラベル名 |
| `anthropic.oidc.*` | `object` (任意) | `federationRuleId` / `organizationId` / `serviceAccountId` / `workspaceId` / `audience`（`"https://api.anthropic.com"`）。通常は Repository variables 側で渡しますが、設定ファイル側でのフォールバック指定にも対応 |
| `board.owner` | `string` (`""`) | カンバン（Projects v2）を所有する Organization 名（またはユーザー名。空文字時はリポジトリオーナーを使用） |
| `board.projectNumber` | `number \| null` (`null`) | Projects v2 のボード番号（URL 末尾 `.../projects/<N>` の数値。`null` 時はリポジトリにリンクされた最初の Open ボードを自動検出） |
| `board.reconcileMode` | `string` (`"board-wins"`) | カンバン乖離補正モード（`"board-wins"`: カンバンドラッグ変更をラベルへ逆同期 / `"label-wins"`: ラベルを正としてボード位置を戻す / `"latest-wins"`: 更新時刻が新しい方を正とする） |
| `board.fields` / `statuses` | `object` | カンバン上のカスタムフィールド名および7ステータスの選択肢名（`setup-board.sh` と一致） |
| `nodeVersion` | `string` (`"24"`) | 品質ゲート実行環境の Node.js バージョン |
| `packageManager` | `string` (`"pnpm@10.11.0"`) | Corepack で有効化するパッケージマネージャ指定（例: `"pnpm@10.11.0"`, `"npm"`） |
| `commands.*` | `string` | `install` / `lint` / `typecheck` / `build` / `test`（実装・監査時に順次実行、空文字の項目はスキップ）およびリリース後の `smokeTest` |
| `guardrails.riskMatrix` | `object` | 3×3 `Impact`（行）× `Severity`（列）ごとの AI 自動実装許容マップ（`true`: AI 実行可 / `false`: `Wait` 退避。部分指定も可） |
| `guardrails.gate1.enabled` | `boolean` (`true`) | 関門①（`Ready` 着手前のリスクマトリクス判定）を有効にするか |
| `guardrails.gate1.requireRiskLabels` | `boolean` (`true`) | 関門①有効時に `impact:*` / `severity:*` ラベル未付与の Issue を `Wait` へ退避するか（`false` で未付与でも着手許可） |
| `guardrails.gate2.enabled` | `boolean` (`true`) | 関門②（PR 実差分ガードレール＆AI リスク再評価）を有効にするか |
| `guardrails.gate2.checkRiskMatrix` | `boolean` (`true`) | 関門②で AI が再評価した `Impact × Severity` に対しても `riskMatrix` を適用するか |
| `guardrails.gate2.checkSpecAlignment` | `boolean` (`true`) | 関門②で元 Issue 仕様との整合性（`spec_aligned`）チェックを必須とするか |
| `guardrails.maxChangedFiles` | `number \| null` (`12`) | 1 PR あたりの最大変更ファイル数（超過時は `Wait` 退避、`null` または `0` で上限解除） |
| `guardrails.maxChangedLines` | `number \| null` (`300`) | 1 PR あたりの最大変更行数 `added + deleted`（超過時は `Wait` 退避、`null` または `0` で上限解除） |
| `guardrails.maxReviewIterations` | `number` (`3`) | 1 PR あたりの `Request changes` 自動手直し最大反復回数（超過時は無限ループ防止のため `Wait` へ退避） |
| `guardrails.autoRebaseOnConflict` | `boolean` (`true`) | PR Approve 時にベースブランチとの競合・遅れがある場合、自動リベース（および非保護パスの競合解消）＋品質ゲート再検証を試行するか（`false` または解消不能時は明示コメント付きで `Wait` へ退避） |
| `guardrails.protectedGlobs` | `string[]` | AI による変更を禁止する glob パターン配列（1ファイルでも一致したら `Wait` へ退避） |
| `guardrails.forbidTestDeletion` | `boolean` (`true`) | 既存テストファイルの削除や `it()` / `test()` ケース数の減少を禁止するか |
| `reviewers` | `string[]` (`[]`) | Bot が PR 作成時に自動で `--reviewer` 指定する人間の GitHub ユーザー名リスト |
| `loop.enabled` | `boolean` (`true`) | リリース検証成功後に次の改善タネ Issue の自動探索・起票を行うか |
| `loop.maxOpenAiBacklogIssues` | `number` (`2`) | 未着手の AI 起票 `Backlog` Issue の同時上限数（過剰起票防止スロットリング） |
| `loop.focusAreas` | `string[]` | 次期改善タネ探索時に優先調査するディレクトリパス配列 |

---

## 8. 本リポジトリ自体の開発・検証コマンド

```bash
npm install
npm run typecheck   # tsc --noEmit (strict + erasableSyntaxOnly)
npm test            # Node native TypeScript test runner (--experimental-strip-types)
```

---

## 9. ライセンス (License)

本プロジェクトは [Apache License 2.0](./LICENSE) のもとで提供されています。
