# `ai-loop-workflows`

**GitHub Projects v2（カンバン）× GitHub Actions × Claude Code による自律型ループエンジニアリング共通ワークフロー基盤**

`ai-loop-workflows` は、人間と AI エージェントがカンバンを介して協調し、**`Ready` から `Release` までのステータス進行・実装・差分監査・リリース検証を AI が自動実行し、人の判断が必要な事象はすべて `Wait` へエスカレーションする** Reusable Workflows（再利用可能ワークフロー）＆ TypeScript エンジンです。

カンバンボード情報や保護パスなどのリポジトリ固有ルールはすべて呼び出し元（プロダクト側リポジトリ）の `.github/ai-loop.config.json` に集約されており、本リポジトリは特定プロダクトに依存しない汎用基盤として動作します。

---

## 1. 開発の概要・設計原則

1. **AI が自動実装を進める対象は `AI` タグ（ラベル）が付与された Issue のみに限定する**
   - 人間自身が実装する通常の Issue と明確に区別するため、**`AI` ラベル（`aiLabel`）が付与されたタスクのみ** AI 自動実装パイプライン（`Ready` → `Release`）の対象になります。`AI` ラベルがない Issue は `Ready` に移動しても AI は一切介入・変更しません。
2. **人間は「意思決定（`AI` + `Ready` への着手判断・PR Approve・最終 `Done` 確認）」を担う**
   - 人間がタイトルのみで Issue を作成すると AI が仕様書を調査・執筆します。人間は内容を確認して `AI` と `status:ready` ラベルを付与するだけで、AI が `Ready` → `InProgress` → `InReview` → `Release` までを自動進行します。
3. **AI が自動実行するステータス移動は `Ready` 〜 `Release` 間に限定する**
   - `Backlog` → `Ready`（着手承認）と `Release` → `Done`（最終完了判断）は人間がオーナーシップを持ち、AI が勝手に着手したり Issue を Close して `Done` に進めたりしない安全境界を設けています。
4. **人の判断が必要な事柄が発生した場合は即座に `Wait` へ移動する**
   - 仕様の曖昧さ、中〜高リスク判定、実装・テストエラー、保護パス変更や変更行数超過、デプロイ検証エラーなど、AI だけで安全に判断できない事象が起きた場合はすべて自動で `Wait` ステータスへ退避させて人間に通知します。

---

## 2. カンバン 7 ステータス定義と状態遷移フロー

```mermaid
flowchart LR
    B["Backlog<br/>(AI仕様調査)"] -->|"👤 人間が仕様確認し<br/>AI + status:ready 付与"| RD["Ready<br/>(AIタグ対象)"]
    RD -->|"🤖 AI判定領域<br/>(Low×Low / Low×Med / Med×Low)"| IP["InProgress<br/>(AI実装・テスト)"]
    IP -->|"🤖 PR作成"| IR["InReview<br/>(AI差分監査)"]
    IR -->|"👤 人間 Approve<br/>🤖 自動マージ"| REL["Release<br/>(疎通検証 & 次Issue探索)"]
    REL -->|"👤 人間が最終確認"| DN["Done"]
    REL -.->|"↺ 新規改善タネ起票 (AIタグ)"| B

    B -.->|"⚠️ 仕様に要判断事項"| W["Wait<br/>(人の判断待ち)"]
    RD -.->|"⚠️ 人間判定領域<br/>(Med×Med または High含む)"| W
    IP -.->|"⚠️ 実装/テスト失敗"| W
    IR -.->|"🛑 保護パス変更・差分拡大"| W
    REL -.->|"❌ デプロイ疎通失敗"| W
    W -.->|"👤 人間が判断・修正し<br/>status:ready 再付与"| RD
```

### 各ステータスの役割分担

| ステータス | カラー | 遷移主体 | トリガー / 条件 | 実行される処理 |
| :--- | :---: | :---: | :--- | :--- |
| **`Backlog`** | `Gray` | 👤 人間 | `issues: [opened]` | コードベースを Read-Only 調査し、実装仕様・受け入れ条件・初期 `Impact`/`Severity` を Issue 本文へ追記する（`Ready` へは自動移動しない）。 |
| **`Ready`** | `Blue` | 👤 **人間** | **`AI`** + `status:ready` 付与 | **`AI` タグが付与された Issue のみ** AI 自動実装が起動し、3×3 リスク判定マトリクスを検証する（`AI` タグなし Issue はスキップ）。 |
| **`InProgress`** | `Green` | 🤖 **AI** | `Ready` で AI 担当領域確認時 | AI がステータスを `InProgress` に移動し、作業ブランチで実装＋品質ゲート（`lint`/`typecheck`/`build`/`test`）を実行する。 |
| **`InReview`** | `Yellow` | 🤖 **AI** | PR 作成・更新時 | PR 作成後に Issue 最上部へ `Pull Request` リンク項目を追加して `InReview` へ移動。続けて機械的ガードレール＋AI 実差分監査を実行し、問題なければ PR に `auto-release:eligible` を付与する。 |
| **`Release`** | `Purple` | 🤖 **AI（終点）** | 人間の PR **Approve** 時 | `auto-release:eligible` の PR を自動 Squash Merge して `Release` へ移動。続けて本番スモーク検証を実行し、次の低リスク改善タネ Issue を `Backlog` に起票する。 |
| **`Wait`** | `Red` | 🤖 **AI 退避** | 要判断・異常検知時 / `status:wait` 付与 | 要件不明確、人間判定リスク領域、CI/実装エラー、保護パス変更・行数超過、リリース疎通失敗時に自動移動し、判断依頼コメントを投稿する。 |
| **`Done`** | `Pink` | 👤 **人間** | `status:done` 付与 または Issue **Close** 時 | `Release` 検証レポートを人間が確認して Issue を Close（または `status:done` ラベル付与）すると、カンバンも自動で `Done` カラムへ同期される。 |

---

## 3. 安全性を担保する「3×3 リスク判定マトリクス ＆ 2段階ガードレール」

### Impact × Severity 判定マトリクス（`AI` タグ付き Issue 対象）

| Impact ＼ Severity | **Low** | **Medium** | **High** |
| :---: | :---: | :---: | :---: |
| **Low** | 🤖 **AI** | 🤖 **AI** | 👤 **人間（`Wait`）** |
| **Medium** | 🤖 **AI** | 👤 **人間（`Wait`）** | 👤 **人間（`Wait`）** |
| **High** | 👤 **人間（`Wait`）** | 👤 **人間（`Wait`）** | 👤 **人間（`Wait`）** |

* **関門①：実装着手前ゲート（`implement.ts`）**
  * `AI` タグ付きで `Ready` に移動された Issue が上記マトリクスの **AI 担当領域（`Low × Low` / `Low × Medium` / `Medium × Low`）** でない場合、自動実装を行わず `Wait` へ移動します。
* **関門②：実装後・実差分ゲート（`diff-guardrail-policy.ts` + `evaluate-gate.ts`）**
  * 実コード差分の再評価で上記マトリクスの人間領域（`Medium × Medium` または `High` 含む）に引き上げられた場合、または以下の機械的ハード制約に1つでも違反した場合、強制的に `auto-release:blocked` を付与して Issue を **`Wait`** へ移動します：
    1. **保護パス（`protectedGlobs`）の変更**: `.proto` スキーマ、DB マイグレーション、認証・認可基盤、Dockerfile、ワークフロー定義、ロックファイル等
    2. **変更規模の上限超過**: 変更ファイル数 `> maxChangedFiles`（デフォルト 5）または変更総行数 `> maxChangedLines`（デフォルト 120行）
    3. **既存テストの削除**: テストファイルの削除、または既存 `it()` / `test()` ケース数の減少

---

## 4. アーキテクチャ・ディレクトリ構成（TypeScript 6層設計）

Node.js ネイティブ TypeScript 実行（Type Stripping）に準拠しており、Actions ランナー上でビルド待ち時間ゼロで直接 `.ts` モジュールを実行します。

```text
ai-loop-workflows/
├── .github/workflows/                       # [1. Workflow Layer] 宣言的オーケストレーションのみ
│   ├── reusable-kanban-sync.yml             # Label / Issue Close -> カンバン リアルタイム自動同期
│   ├── reusable-spec-writer.yml             # Backlog: 事前調査・仕様策定 (要判断時は Wait)
│   ├── reusable-implementer.yml             # Ready -> InProgress -> InReview (非Low・失敗時は Wait)
│   ├── reusable-review-gate.yml             # InReview: CI・差分監査 (違反時は Wait)
│   ├── reusable-approve-release.yml         # InReview -> Release: Approve による自動マージ
│   └── reusable-deploy-and-loop.yml         # Release: 疎通検証 & 次期Issue探索 (失敗時は Wait)
│
├── src/
│   ├── types/domain.ts                      # 全レイヤー共通のドメイン型・7ステータス定義
│   ├── stages/                              # [2. Stage UseCases] 各フェーズ進行ユースケース
│   │   ├── sync-kanban.ts
│   │   ├── write-spec.ts
│   │   ├── implement.ts
│   │   ├── evaluate-gate.ts
│   │   ├── promote-release.ts
│   │   └── deploy-and-discover.ts
│   ├── policies/                            # [3. Policy Layer] 副作用ゼロの純粋判定関数 (単体テスト対象)
│   │   ├── risk-policy.ts
│   │   └── diff-guardrail-policy.ts
│   └── core/                                # [4. Core Adapter Layer] 外部I/O・実行基盤アダプタ
│       ├── config-loader.ts
│       ├── template-engine.ts
│       ├── oidc-auth.ts                     # GitHub OIDC Workload Identity トークン取得・更新
│       ├── claude-runner.ts
│       ├── github-client.ts
│       ├── shell-runner.ts
│       └── paths.ts
│
├── prompts/                                 # [5. Prompt Layer] Claude Code 指示プロンプト (Markdown)
├── templates/                               # [6. Templates Layer] ドメイン別に整理された全テンプレート群
│   ├── github/                              # GitHub 自動生成ドキュメントドメイン
│   │   ├── issue/
│   │   │   └── spec-body.md                 # Issue 仕様書本文テンプレート
│   │   └── pull-request/
│   │       ├── body.md                      # PR 本文テンプレート
│   │       └── review-gate-comment.md       # PR 差分監査コメントテンプレート
│   └── caller-repo/                         # 呼び出し元プロダクトリポジトリ導入スタータードメイン
│       ├── .github/ai-loop.config.json      # ボード・品質ゲート・保護パスの設定テンプレート
│       ├── .github/workflows/*.yml          # 呼び出し側 GitHub Actions ワークフロー一式 (6本)
│       ├── .github/scripts/setup-board.sh   # カンバン（Projects v2）自動作成・7ステータス色設定スクリプト
│       ├── .github/scripts/setup-labels.sh  # 必須ラベル一括作成スクリプト
│       ├── .github/scripts/smoke-test.sh    # リリース後スモーク検証スクリプトのひな形
│       └── CLAUDE.md                        # プロダクト側の Claude Code 開発規約テンプレート
├── actions/                                 # 単体利用も可能な Composite Actions
└── tests/                                   # 単体テストスイート (`node --test`)
```

---

## 5. 呼び出し元プロダクトリポジトリへの導入手順（`templates/caller-repo/` の利用）

新規プロダクトリポジトリへ導入する際は、本リポジトリの [`templates/caller-repo/`](./templates/caller-repo) ディレクトリ配下をそのまま対象リポジトリのルートへコピーして利用できます：

```bash
cp -R path/to/ai-loop-workflows/templates/caller-repo/. /path/to/your-product-repo/
chmod +x /path/to/your-product-repo/.github/scripts/*.sh
```

コピー後、プロダクトに合わせて以下の3箇所のみ調整します：

1. **`.github/ai-loop.config.json`**: `board.owner` / `board.projectNumber`、`commands`、`guardrails.protectedGlobs`、`reviewers`、`loop.focusAreas` を設定
2. **`CLAUDE.md` & `.github/scripts/smoke-test.sh`**: プロダクト固有の設計規約およびデプロイ後ヘルスチェックコマンドを記載
3. **カンバン・ラベル初期構築**:
   - カンバン作成・7ステータス色設定: `bash .github/scripts/setup-board.sh <owner/repo>`
   - ラベル一括登録: `bash .github/scripts/setup-labels.sh <owner/repo>`

```json
{
  "aiLabel": "AI",
  "board": {
    "owner": "<github-owner>",
    "projectNumber": 1,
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
      "done": "Done",
      "wait": "Wait"
    }
  }
}
```

呼び出し元リポジトリの **Settings > Secrets and variables > Actions** には以下を登録します：

* **Variables（APIキーレス OIDC ＆ GitHub App 認証・推奨）**:
  * `GH_APP_ID`: Organization の GitHub App ID（`Contents` / `Issues` / `Pull requests` / `Organization Projects`: Read & write）
  * `ANTHROPIC_FEDERATION_RULE_ID`: Anthropic Federation Rule ID (`fdrl_...`)
  * `ANTHROPIC_ORGANIZATION_ID`: Anthropic Organization UUID
  * `ANTHROPIC_SERVICE_ACCOUNT_ID`: Service Account ID (`svac_...`)
  * `ANTHROPIC_WORKSPACE_ID`: Workspace ID (`wrkspc_...`)
  * ※ Anthropic コンソールのサブジェクトパターンには `repo:<owner>@<owner_id>/<repo>@<repo_id>:*` を設定します。
* **Secrets**:
  * `GH_APP_PRIVATE_KEY`: GitHub App の秘密鍵（`.pem` 全文・推奨。ジョブごとに1時間有効の短命 Bot トークンを発行し、個人の PAT を不要にします）
  * `PROJECT_PAT`（任意フォールバック）: GitHub App を使わない場合のみ設定（`repo`, `project` スコープ）
  * `ANTHROPIC_API_KEY`（任意フォールバック）: OIDC を使わない場合のみ設定

---

## 6. 本リポジトリの開発・検証コマンド

```bash
npm install
npm run typecheck   # tsc --noEmit (strict + erasableSyntaxOnly)
npm test            # Node native TypeScript test runner
```

---

## 7. ライセンス (License)

本プロジェクトは [Apache License 2.0](./LICENSE) のもとで提供されています。
