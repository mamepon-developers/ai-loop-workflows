# `ai-loop-workflows`

**GitHub Projects v2（カンバン）× GitHub Actions × Claude Code による自律型ループエンジニアリング共通ワークフロー基盤**

`ai-loop-workflows` は、人間と AI エージェントがカンバンを介して協調しながら **「Issue 事前調査・仕様策定 → 低リスクタスクの自動実装 → 実差分の二重リスク監査 → 人間 Approve による自動マージ＆デプロイ疎通検証 → 次の改善 Issue の自動発見・起票」** という開発サイクルを自律的に回し続けるための **Reusable Workflows（再利用可能ワークフロー）＆ TypeScript エンジン** です。

プロダクト側のリポジトリに業務ロジックと無関係な肥大化したスクリプトを持ち込むことなく、薄い呼び出し用 YAML と設定ファイル（`.github/ai-loop.config.json`）を配置するだけで導入できます。

---

## 1. 開発の概要・背景コンセプト

従来の AI コーディング支援は「単発のコード生成」や「PR レビュー補助」に留まりがちでした。本プロジェクトでは開発プロセス全体をひとつの **閉ループ（Loop Engineering）** として捉え、以下の3原則に基づいて自動化と安全性を両立しています。

1. **人間は「意思決定（仕様の合意・コードの最終承認）」に集中する**
   - 人間は **タイトルだけ** で Issue を起票し、AI が調査・執筆した仕様書を確認して `status:inprogress` ラベルを付けるだけで実装〜PR作成までが自動進行します。
2. **影響度・重要度が小さい変更（Low Risk）のみを自動リリースに乗せる**
   - 実装前の初期評価だけでなく、**実際に生成された `git diff` に対して機械的ルールと AI 監査の二重ゲート** をかけ、安全な変更のみが人間の Approve 後に自動マージ・デプロイされます。
3. **リリース完了を起点に、AI 自身が次の改善タネを見つけてループを回す**
   - デプロイ・疎通ヘルスチェックが成功して `Done` になった直後、AI がコードベースから低リスクかつ価値の高い改善点を1件発見し、新規 Issue（タイトルのみ）を `Backlog` に自動起票して次のサイクルへ繋げます。

---

## 2. カンバン連動ワークフロー全体図

```mermaid
flowchart TB
    subgraph Kanban["GitHub Projects v2 (カンバン) & 人間の操作"]
        direction LR
        B["1. Backlog<br/>(タイトルのみ起票)"] -->|"人間が仕様確認・修正し<br/>status:inprogress 付与"| I["2. Inprogress<br/>(自動実装)"]
        I -->|"PR作成 & レビュー依頼"| R["3. Review<br/>(差分監査 & 人間レビュー)"]
        R -->|"人間が PR を Approve<br/>(Low維持時のみ自動進行)"| REL["4. Release<br/>(自動マージ & デプロイ検証)"]
        REL -->|"本番ビルド & 疎通成功"| D["5. Done<br/>(完了 & Issue Close)"]
        D -.->|"↺ 次の低リスク改善Issueを自動起票"| B
    end

    subgraph Engine["ai-loop-workflows (本リポジトリ)"]
        S1["write-spec.ts<br/>コード調査・仕様追記・初期リスク判定"]
        S2["implement.ts<br/>【関門①】Low×Low確認 → 実装・テスト・PR作成"]
        S3["evaluate-gate.ts<br/>【関門②】機械ガードレール + AI実差分再評価"]
        S4["promote-release.ts<br/>eligible確認 → Release移動 & Squash Merge"]
        S5["deploy-and-discover.ts<br/>スモーク検証 → Done移動 → 次期Issue探索"]
    end

    B ==> S1
    I ==> S2
    R ==> S3 & S4
    REL ==> S5
```

### 各ステータスの役割分担

| カンバン Status | トリガー | 👤 人間のアクション | 🤖 AI (`ai-loop-workflows`) のアクション |
| :--- | :--- | :--- | :--- |
| **Backlog** | `issues: [opened]` | タイトルのみで Issue を作成（または AI 自動起票分を確認）し、生成された仕様書をチェック・微修正する | コードベースを Read-Only 調査し、実装仕様・受け入れ条件・初期 `Impact` / `Severity` を Issue 本文とカンバンに記録 |
| **Inprogress** | `issues: [labeled]` (`status:inprogress`) | 仕様確定の合図として Issue に `status:inprogress` ラベルを付与する | `impact:low` かつ `severity:low` であることを確認後、作業ブランチで実装・Lint/型検査/ビルド/単体テストを実行し、PR を作成して `Review` へ移動 |
| **Review** | `pull_request` / `pull_request_review` | AI 監査レポートと PR 差分を確認し、問題なければ **Approve** する | 実差分を機械ガードレール＋AIで再評価し、Low 維持なら `auto-release:eligible`、逸脱があれば `auto-release:blocked` を付与 |
| **Release** | PR Approved (`eligible` 時) | 操作不要（Approve により自動遷移） | カンバンを `Release` に移動し、`develop` ブランチへ自動 Squash Merge を実行 |
| **Done & Loop** | `push: [develop]` / `workflow_dispatch` | カンバンの `Done` 到達と新規 Backlog Issue を確認する | 本番コンテナ起動＆疎通テスト成功で Issue を Close し `Done` へ移動（失敗時は `Inprogress` へ自動差し戻し）。続けて次の改善 Issue を1件起票し `Backlog` へ還流 |

---

## 3. 安全性を担保する「2段階リスクガードレール」

AI の自己申告だけを信用して自動リリースを行うと破壊的変更が混入する恐れがあるため、**機械的ハード制約（決定論的チェック）** と **AI セマンティック監査** を組み合わせています。

* **関門①：実装前ゲート（`implement.ts`）**
  * `impact:low` かつ `severity:low` ラベルを持たない Issue は自動実装せず、人間による設計・タスク分割を促すコメントを残して停止します。
* **関門②：実装後・実差分ゲート（`diff-guardrail-policy.ts` + `evaluate-gate.ts`）**
  * 以下のハード制約に **1つでも違反した場合、AI の判定に関わらず強制的に `auto-release:blocked` へ昇格** し、人間が Approve しても自動マージ・自動 Release されなくなります：
    1. **保護パス（`protectedGlobs`）の変更**: `.proto` スキーマ、DB マイグレーション、認証・認可サービス、Dockerfile、ワークフロー定義、ロックファイルなど
    2. **変更規模の上限超過**: 変更ファイル数 `> maxChangedFiles`（デフォルト 5）または追加＋削除行数 `> maxChangedLines`（デフォルト 120行）
    3. **既存テストの削除**: `*.test.ts` / `*.spec.ts` ファイルの削除、または既存 `it()` / `test()` ケース数の減少

---

## 4. アーキテクチャ・ディレクトリ構成（TypeScript 6層設計）

見通し・保守性・単体テスト容易性を最大化するため、ワークフロー YAML にはインラインスクリプトやプロンプトを一切書かず、6つのレイヤーに責務を分離しています。Node.js ネイティブの TypeScript 実行（Type Stripping）に準拠しているため、Actions ランナー上でトランスパイル待ち時間ゼロで動作します。

```text
ai-loop-workflows/
├── .github/workflows/                       # [1. Workflow Layer] 宣言的オーケストレーションのみ (各65〜80行)
│   ├── reusable-spec-writer.yml             # Backlog: 事前調査・仕様策定ラッパ
│   ├── reusable-implementer.yml             # Inprogress: 自動実装ラッパ
│   ├── reusable-review-gate.yml             # Review: CI・差分監査ゲートラッパ
│   ├── reusable-approve-release.yml         # Approve -> Release: 昇格＆自動マージラッパ
│   └── reusable-deploy-and-loop.yml         # Release -> Done & Loop: 疎通検証＆次期Issue起票ラッパ
│
├── src/
│   ├── types/
│   │   └── domain.ts                        # 全レイヤー共通のドメイン型・インターフェース定義
│   ├── stages/                              # [2. Stage UseCases] 各カンバンフェーズの進行シナリオ
│   │   ├── write-spec.ts
│   │   ├── implement.ts
│   │   ├── evaluate-gate.ts
│   │   ├── promote-release.ts
│   │   └── deploy-and-discover.ts
│   ├── policies/                            # [3. Policy Layer] 副作用ゼロの純粋判定ロジック (単体テスト対象)
│   │   ├── risk-policy.ts                   # Gate 1/2/3 の合否判定・ループ起票クォータ判定
│   │   └── diff-guardrail-policy.ts         # 保護パスGlob・ファイル数/行数上限・既存テスト削除検知
│   └── core/                                # [4. Core Adapter Layer] 外部I/O・実行基盤アダプタ
│       ├── config-loader.ts                 # ai-loop.config.json ローダ & デフォルト正規化
│       ├── template-engine.ts               # 1パス安全プレースホルダ描画エンジン
│       ├── claude-runner.ts                 # Claude Code CLI ヘッドレス実行 & JSON 抽出アダプタ
│       ├── github-client.ts                 # GitHub REST / GraphQL (Projects v2) 型付きクライアント
│       ├── shell-runner.ts                  # Corepack / 品質ゲート / Git コマンド実行ヘルパ
│       └── paths.ts                         # パス解決ユーティリティ
│
├── prompts/                                 # [5. Prompt Layer] Claude Code 指示プロンプト (Markdown)
│   ├── spec-writer.md
│   ├── implementer.md
│   ├── review-judge.md
│   └── issue-discoverer.md
│
├── templates/                               # [6. Presentation Layer] Issue / PR コメント用テンプレート
│   ├── issue-spec-body.md
│   ├── pr-body.md
│   └── review-gate-comment.md
│
├── actions/                                 # 単体利用も可能な Composite Actions
│   ├── project-sync/                        # Issue排他ラベル ⇔ GitHub Projects v2 GraphQL 同期
│   └── guardrail-check/                     # git diff ガードレール評価アクション
│
├── examples/magigyaguchan/                  # 呼び出し元リポジトリへの導入サンプル一式
└── tests/                                   # 単体テストスイート (`node --test`)
```

### カスタマイズ早見表（どこを編集すればよいか）

| 変更したい内容 | 編集対象ファイル |
| :--- | :--- |
| AI の調査観点・実装指示・プロンプト調整 | `prompts/*.md` |
| Issue 仕様書や PR 監査コメントのフォーマット変更 | `templates/*.md` |
| 自動実装・自動 Release の合否判定ロジック変更 | `src/policies/risk-policy.ts` |
| プロダクト固有の保護パス・行数上限・テストコマンド変更 | 呼び出し元リポジトリの `.github/ai-loop.config.json` |

---

## 5. プロダクトリポジトリへの導入手順

### Step 1: プロダクトリポジトリ専用の GitHub Projects v2（カンバン）作成
対象プロダクトリポジトリ（例: `https://github.com/mamepone/magigyaguchan/projects`）の **Projects タブ > New project**（Board ビュー推奨）からリポジトリ紐づきのボードを作成し、以下の3つの **Single Select** フィールドを設定します：
* `Status`: `Backlog`, `Inprogress`, `Review`, `Release`, `Done`
* `Impact`: `Low`, `Medium`, `High`
* `Severity`: `Low`, `Medium`, `High`

> ※リポジトリの Projects タブにリンクされたオープン中のボードが1つであれば**自動的にそのプロダクト専用ボードを検出して同期**します（1つのリポジトリに複数ボードを紐づけて使い分けたい場合のみ `Variables.PROJECT_NUMBER` を指定してください）。

### Step 2: 呼び出し元リポジトリの Secrets / Variables 設定
呼び出し元リポジトリの **Settings > Secrets and variables > Actions** に以下を登録します：
* **Secrets**:
  * `ANTHROPIC_API_KEY`: Claude Code 用 API キー
  * `PROJECT_PAT`: `repo`, `workflow`, `project` スコープを持つ Personal Access Token
  * *(任意・SSH実サーバーデプロイを行う場合)* `DEPLOY_SSH_HOST`, `DEPLOY_SSH_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_SSH_COMMAND`
* **Variables** *(任意)*:
  * `PROJECT_NUMBER`: リポジトリに複数の Project をリンクしている場合にのみ対象番号を指定（1リポジトリ1ボード運用の場合は設定不要で自動解決されます）

### Step 3: 設定ファイル（`.github/ai-loop.config.json`）と Caller YAML の配置
`examples/magigyaguchan/` を参考に、呼び出し元リポジトリへ `.github/ai-loop.config.json` と `.github/workflows/*.yml`（各20行程度の `workflow_call` 定義）を配置し、`setup-labels.sh` で初期ラベルを作成します。

---

## 6. 本リポジトリの開発・検証コマンド

外部ランタイム依存ゼロで開発・検証が可能です（Node.js `>=22.6.0` / Node 24 推奨）。

```bash
# 型チェック用の開発依存（typescript / @types/node）をインストール
npm install

# 厳格な TypeScript 型検査（strict + erasableSyntaxOnly）
npm run typecheck

# 単体テストの実行（ガードレール・リスク判定ポリシー・テンプレート＆JSON抽出）
npm test
```
