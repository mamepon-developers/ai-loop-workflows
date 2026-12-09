# `ai-loop-workflows`

**Issueにラベルを付けるだけで、AI（Claude Code）が実装 → PR作成 → 修正 → マージまで進めてくれる、GitHub Actions の共通ワークフロー集です。**

## ざっくり言うと

- **人がやるのは「判断」**: 「IssueをAIに任せる（または大きな要件を `Project` にする）」「PRをレビュー（Approve / Request changes）する」
- **AIがやるのは「作業」**: `Project` の子 Issue 分割、仕様の下書き、実装、検証、レビュー指摘の修正、マージ＆完了クローズ、次の改善案の起票
- **AIが迷ったときは「止まる」**: 作業を中断して `Wait` に移し、Issueコメントで人に確認

進み具合は GitHub Projects のカンバン（8ステータス）で確認できます。

プロダクトごとの設定（カンバン、実行コマンド、AI に触らせたくないファイル、レビュアーなど）は、使う側のリポジトリの `.github/ai-loop.config.json` に書きます。このリポジトリ自体は特定のプロダクトに依存せず、**このリポジトリ自身の開発もこの自律ループで運用（ドッグフーディング）しています**。

---

## 目次

1. [全体の構成](#1-全体の構成)
2. [基本の流れ](#2-基本の流れ)
3. [安全のための仕組み](#3-安全のための仕組み)
4. [その他の挙動](#4-その他の挙動)
5. [ディレクトリ構成](#5-ディレクトリ構成)
6. [導入手順](#6-導入手順)
7. [設定リファレンス](#7-設定リファレンス)
8. [このリポジトリの開発](#8-このリポジトリの開発)
9. [ライセンス](#9-ライセンス)

---

## 1. 全体の構成

このリポジトリ（ワークフロー本体）と、実際に使うプロダクトのリポジトリは分けて管理します。Organization が別でも使えます。

```mermaid
flowchart LR
    Human["👤 Developer"]

    subgraph ProductOrg["ProductOrg"]
        Repo["📦 Product Repo"]
        Board["📋 Projects v2"]
        Bot["🤖 GitHub App"]
    end

    subgraph EngineOrg["WorkflowOrg"]
        Engine["⚙️ ai-loop-workflows (Public)"]
    end

    subgraph Anthropic["Anthropic"]
        Claude["🧠 Claude OIDC"]
    end

    Human -->|"Issue/ Review / Close"| Repo
    Repo -->|"workflow_call"| Engine
    Repo <-->|"PR/ Labels"| Bot
    Bot -->|"GraphQL"| Board
    Bot -.->|"Review Request"| Human
    Repo -->|"OIDC JWT"| Claude
```

| 登場するもの | 置き場所 | 役割 |
| :--- | :--- | :--- |
| **このリポジトリ** | Public | ワークフロー本体・TypeScript のコード・プロンプト・テンプレート。Public なので、別 Org の Private リポジトリからもトークンなしで呼び出せます。 |
| **プロダクトのリポジトリ** | Private / Public | 呼び出し用のワークフロー（8本）と設定ファイル `.github/ai-loop.config.json` を置くだけです。 |
| **カンバン（GitHub Projects v2）** | Organization | プロダクト側の Org に作ります。Org 所有にすると GitHub App の権限だけで更新でき、個人の PAT が不要になります。 |
| **GitHub App（Bot）** | プロダクト側の Org | AI の操作を行う Bot アカウントです。ジョブごとに1時間だけ有効なトークンを発行します。PRやコミットは Bot 名義になるので、**人が自分で PRを Approve できます**（自分が作った PRは Approve できないため）。 |
| **Anthropic（OIDC 認証）** | Anthropic Console | API キーを置かずに Claude を使うための仕組みです。GitHub Actions が発行する一時トークンを Anthropic 側で確認し、その場限りの認証情報を出します。API キーの管理やローテーションが要りません。 |

### ワークフローの分類と責務分担

このリポジトリでは、不要なランナー起動・カンバン二重更新・LLM トークン消費・推論ゆらぎを防ぐため、すべての処理を次の **3 つの層** に明確に分類して実装します。上位の層（標準機能 → 決定論的コード）で完結できる処理は下位の層（Claude）へ降ろしません。

| 分類 | 選定基準（何を任せるか） | 実行基盤・コスト | 境界ルール（やらせないこと） |
| :--- | :--- | :--- | :--- |
| **1. GitHub Projects v2（カンバン）標準 Workflows でやるべき機能** | 設定ファイルやドメインルールに依存せず、GitHub 標準イベントだけで即時完結するカンバン登録と初期配置 | GitHub 標準機能（Actions ランナー起動ゼロ） | `Release` / `Done` / `Wait` などのドメイン固有ステータス遷移には関与させない（競合する標準項目は OFF） |
| **2. GitHub Actions の決定論的コードでやるべき機能（Claude は使わない）** | 入力に対して結果が一意に決まるルール判定・ガードレール・状態遷移・Git / GitHub API 操作・コマンド実行 | GitHub Actions 上の TypeScript（LLM 呼び出し・CLI セットアップゼロ） | 決定論的にスキップ・`Wait` 退避・合格が確定する経路では Claude を起動しない |
| **3. Claude（LLM）に実現させるべき機能** | コード読解・自然言語の解釈・設計／分割・コード生成／編集・意味的整合性の評価など、定型ルールで書けない推論と編集 | Claude Code CLI（必要な時点でのみ遅延起動） | 直接ラベルやカンバン・PR を操作させず、出力の検証と状態遷移は必ず決定論的コード側で行う |

#### 1. GitHub Projects v2（カンバン）標準 Workflows でやるべき機能

リポジトリ固有の設定（`.github/ai-loop.config.json`）やラベル体系を参照する必要がない、カンバンへの初期登録と初期ステータス配置だけを担います。

| トリガー | ビルトイン Workflow 名 | 設定 | 処理内容・責務（OFF の場合は無効化理由） |
| :--- | :--- | :---: | :--- |
| リポジトリで新規 Issue が Open されたとき<br/>（フィルタ: `is:issue is:open`） | **`Auto-add to project`** | **ON（必須）** | 新規オープン時の Issue を Projects v2 カンバンへ自動登録する（Actions ランナー起動ゼロ）。 |
| 親 Issue に子 Issue（Sub-issue）が追加されたとき | **`Auto-add sub-issues to project`** | **任意（ON 可）** | 子 Issue（Sub-issues）をカンバンへ自動追加する（ステータスを上書きしないため競合しない）。 |
| カンバンにアイテム（Issue）が追加されたとき | **`Item added to project`** | **ON（必須）** | 追加直後のカードの初期フィールド値を `Status: Backlog` に設定する。 |
| Issue / PR がクローズされたとき | `Item closed` | **OFF（必須）** | 自動で `Done` へ移してしまい、単体・子 Issue の完了状態（`Release`）を上書きするため無効化。 |
| PR がマージされたとき | `Pull request merged` | **OFF（必須）** | マージ時に `Done` へ移してしまい、`Release` を上書きするため無効化。 |
| PR が Issue にリンクされたとき | `Pull request linked to issue` | **OFF（必須）** | リンク時にステータスを書き換え、`Wait` やラベル同期結果を上書きするため無効化。 |
| カンバン上の Status が変更されたとき | `Auto-close issue` | **OFF（必須）** | スモークテスト通過前に Issue を自動クローズしてしまうため無効化。 |
| PR レビューが Approve されたとき | `Code review approved` | **OFF（必須）** | 承認時にステータスを書き換え、`Wait` などを上書きするため無効化。 |
| PR レビューで Request changes されたとき | `Code changes requested` | **OFF（必須）** | 変更要求時にステータスを書き換え、`Wait` などを上書きするため無効化。 |
| Issue が再オープンされたとき | `Item reopened` | **OFF（必須）** | 再オープン時にステータスを書き換え、ラベル正本の状態を上書きするため無効化。 |

- **スクリプト化できる範囲と GitHub API の制限**: `setup-board.sh` はカンバン作成・リポジトリ連携・8ステータス＆Impact/Severity フィールド設定・`Kanban`（Board）ビュー作成と、**ビルトイン Workflows の現在の ON / OFF 状態の読み取り監査（`--check-workflows`）** までを自動化します。一方、GitHub の GraphQL / REST API にはビルトイン Workflows を有効化・無効化したりフィルタ条件・セット値を変更したりする書き込み API が存在しないため、**ON / OFF の切り替えと条件設定自体は Web UI での手動操作が必要**です（詳細は [Step 3](#step-3-ラベルとカンバンの作成) を参照）。

#### 2. GitHub Actions の決定論的コードでやるべき機能（Claude は使わない）

同じ入力に対して常に同じ結果を返すべき制御・検査・外部 I/O を TypeScript（`router` / `handler` / `logic` / `presenter`）で担います。決定論的な条件だけで結果が確定する場合は Claude Code CLI のインストールも呼び出しも行いません（全 Reusable Workflow 共通で、先頭の `ResolveCacheHandler` / `CacheLogic` がパッケージマネージャと Claude CLI のキャッシュキー解決のみを担います）。

| トリガー（イベント・発火条件） | ワークフロー（`reusable-*.yml` / Handler） | 決定論的コードで行う内容（Claude 不使用領域） |
| :--- | :--- | :--- |
| **`issues: [labeled]`**<br/>`status:*` / `impact:*` / `severity:*` ラベル付与時 | **`kanban-sync.yml`**<br/>（`reusable-kanban-sync.yml` / `SyncKanbanHandler`・`AdvanceParentProjectHandler`） | ・同種プレフィックスの排他ラベル整理（最新ラベル1つのみ保持）<br/>・Projects v2 GraphQL への書き込み一本化（既存アイテム検索 → アーカイブ解除または未登録時のみ追加 → `Status` / `Impact` / `Severity` 反映）<br/>・子 Issue が `status:release` に到達し全子 Issue が `Release` 揃いになった場合、親 `Project` の統合 PR を自動作成 |
| **`issues: [closed]`**<br/>Issue クローズ時 | **`kanban-sync.yml`**<br/>（`reusable-kanban-sync.yml` / `SyncKanbanHandler`・`AdvanceParentProjectHandler`） | ・完了ステータスの振り分けとカンバン同期（単体・子 Issue → `status:release` / `Release`、親 `Project` Issue → `status:done` / `Done`）<br/>・子 Issue Close により全子 Issue が `Release` 到達となった場合、親 `Project` の統合 PR を自動作成 |
| **`issues: [opened, labeled]`**<br/>`status:project` と `AI` ラベルの両方が揃ったとき | **`project-decomposer.yml`**<br/>（`reusable-project-decomposer.yml` / `DecomposeProjectHandler`） | ・未分割・起動適格性チェック<br/>・ベースブランチから統合ブランチ（既定: `ai/project-<N>`、`branches.projectBase` で変更可）を作成・Push<br/>・*(Claude 分割後)* 子 Issue 一括作成・ラベル付与、Sub-issues API での親子紐付け、親 Issue 本文への分割一覧＆「統合 PR: 未作成」追記（要人間判断時は `status:wait` + `human-decision-required` で退避） |
| **`issues: [labeled]`**<br/>仕様未生成（`<!-- ai-spec-generated -->` なし）の Issue に `AI` 付与、または `AI` 付きに `status:backlog` 付与時 | **`spec-writer.yml`**<br/>（`reusable-spec-writer.yml` / `WriteSpecHandler`） | ・適格性判定（本文が空／HTML コメントのみ、かつステータス未設定／`status:backlog` かを検査。人間が仕様記入済みなら上書きせず終了）<br/>・*(Claude 起草後)* 最新 Issue 再取得による競合防止、テンプレート整形での本文更新、`status:backlog` と正規化済み `impact:*` / `severity:*` 付与（要判断時も `Wait` へは移さず `Backlog` のまま `human-decision-required` 付与） |
| **`issues: [labeled]`**<br/>`AI` と `status:ready` ラベルの両方が揃ったとき | **`implementer.yml`**<br/>（`reusable-implementer.yml` / `ImplementHandler`） | ・**チェック①（Gate 1 / `RiskLogic`）**: `human-decision-required` 残存確認・必須リスクラベル検査・リスク表（`Impact × Severity`）照合（不可なら Claude 未起動で `Wait` 退避）<br/>・`status:inprogress` 更新、作業ブランチ（既定: `ai/issue-<N>`、`branches.*` で変更可。子 Issue は統合ブランチ起点、`Wait` 再開時は既存 PR ブランチ引継ぎ）準備、既存フォーマッタ差分の事前記録<br/>・*(Claude 実装後)* AI 未編集ファイルのフォーマッタ差分巻き戻し、品質ゲート（`install` / `lint` / `typecheck` / `build` / `test`）実行、コミット<br/>・*(受け入れ条件検証後)* 必須項目未達なら Push・PR 作成を止め `Wait` 退避。達成時は Push、受け入れ条件チェックボックス＆PR リンク反映、PR 作成（`AI` 付与・`reviewers` 指定）、`status:inreview` 更新 |
| **`pull_request: [opened, synchronize]`**<br/>`AI` ラベル付き、または `ai/issue-*` ブランチの PR 作成・更新時（`AI` ラベルのない統合 PR は対象外） | **`review-gate.yml`**<br/>（`reusable-review-gate.yml` / `EvaluateGateHandler`） | ・**チェック② ハード制約検査（Gate 2 / `DiffGuardrailLogic`）**: 保護パス `protectedGlobs`・変更ファイル数 `maxChangedFiles`・変更行数 `maxChangedLines`・既存テスト削除禁止 `forbidTestDeletion` を検査（ハード違反時や AI 意味監査無効時は Claude 未起動で短絡評価）<br/>・監査結果コメントを Issue に投稿し、合格なら PR に `auto-release:eligible` 付与、不合格なら `auto-release:blocked` 付与＋Issue を `status:wait` へ退避 |
| **`pull_request_review: [submitted]`**<br/>人間（非 Bot）が AI PR に `changes_requested` を送信したとき | **`revise-pr.yml`**<br/>（`reusable-revise-pr.yml` / `RevisePrHandler`） | ・手直し反復回数上限（`maxReviewIterations`）判定（超過時は Claude 未起動で `Wait` 退避）<br/>・`status:inprogress` 更新、PR ブランチ取得、既存フォーマッタ差分の事前記録<br/>・*(Claude 修正後)* 未編集ファイルの差分巻き戻し、品質ゲート実行、コミット＆Push<br/>・*(サマリー生成後)* PR への修正サマリー投稿、インラインスレッド返信、`reviewers` への再レビュー依頼、`status:inreview` 更新 |
| **`pull_request_review: [submitted]`**<br/>AI PR が `approved` されたとき | **`approve-release.yml`**<br/>（`reusable-approve-release.yml` / `PromoteReleaseHandler`・`AdvanceParentProjectHandler`） | ・マージ適格性（`auto-release:eligible` 等）と競合状態の判定<br/>・競合なしなら直接 Squash Merge。ベースブランチ進行時は自動 `git rebase` を試行し、クリーンに成功すれば Claude 不使用で品質ゲート＆チェック②ハード制約を再検証して Push → Squash Merge（保護パス競合時は Claude 未起動で `Wait` 退避）<br/>・`status:release` 更新、統合ブランチ向け子 Issue の明示的 Close、全子 Issue の `Release` 到達検知による親 `Project` 統合 PR 自動作成＆レビュアー指定 |
| **`push`（デフォルトブランチ）**<br/>または **`workflow_dispatch`**（`discover_only` 指定可） | **`deploy-and-loop.yml`**<br/>（`reusable-deploy-and-loop.yml` / `DeployAndDiscoverHandler`・`AdvanceParentProjectHandler`） | ・（通常実行時）`commands.smokeTest` および任意 SSH デプロイを実行。通過で対象 `Release` Issue を完了コメント付き Close＆親 `Project` 進行判定、失敗で `Wait` 退避<br/>・次期改善 Issue 起票のクォータ・起動条件（`loop.enabled`・未着手上限 `maxOpenAiBacklogIssues`・`discover_only` または完了 AI `Release` Issue あり）の判定<br/>・*(Claude 提案後)* 空本文＋`AI`・`ai-discovered` ラベル付きで新規 Issue 起票 |

> ※ このリポジトリ（`ai-loop-workflows`）自身には、上記 8 本に加えて `push` / `pull_request` トリガーで並列実行される CI ワークフロー 3 本（`lint.yml` / `typecheck.yml` / `test.yml`）も配置されています。

#### 3. Claude（LLM）に実現させるべき機能

コードベース全体の文脈理解、自然言語の要件・レビュー指摘の解釈、設計・コード編集、意味的な妥当性判断など、決定論的コードでは書けない **9 つの推論・編集タスク（`prompts/*.md`）** のみを担います（必要な時点でのみ `ClaudeRepositoryImpl` が CLI を遅延セットアップ・起動します）。

| トリガー（呼び出し元ワークフローと起動条件） | プロンプト定義（`prompts/*.md`） | 権限・出力形式 | Claude が行う推論・編集内容 |
| :--- | :--- | :--- | :--- |
| **`project-decomposer.yml`**<br/>`status:project` + `AI` 付与時（未分割・適格性チェック通過後） | **`project-decomposer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | 親 `Project` のコード調査を行い、ガードレール行数上限内で自己完結できる子 Issue 群へ分割・設計し、AI 担当タスクと人間担当・要判断事項を切り分ける。 |
| **`spec-writer.yml`**<br/>空本文の Backlog Issue への `AI` ラベル付与時（適格性チェック通過後） | **`spec-writer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | 空本文 Issue のタイトル・人間コメント・関連コード調査から、仕様書・受け入れ条件チェックリスト・初期 `Impact / Severity` を起草する。 |
| **`implementer.yml`**<br/>`AI` + `status:ready` 付与後、チェック①（Gate 1: リスク表・要判断ラベル検査）を通過したとき | **`implementer.md`** | ワークスペース編集エージェント | 仕様書・`CLAUDE.md`・人間コメント（`Wait` 再開時の未対応レビュー指摘を含む）に基づくコード実装と単体テスト追加を行う。 |
| **`implementer.yml`**<br/>実装＆全品質ゲート通過後、Push・PR 作成前に未チェックの受け入れ条件があるとき | **`acceptance-checker.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | PR 作成前の実装差分（`git diff`）とテスト結果が Issue の各受け入れ条件を実質的に満たしているかを検証する（必須項目未達なら決定論的コード側で Push・PR 作成を止め `Wait` へ退避）。 |
| **`review-gate.yml`**<br/>AI PR 作成・更新時、チェック②ハード制約をすべて通過し `checkRiskMatrix` または `checkSpecAlignment` が有効なとき | **`review-judge.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | ハード制約を通過した実差分の意味的なリスク（`Impact / Severity`）再評価と、Issue 仕様からの逸脱有無の監査を行う。 |
| **`revise-pr.yml`**<br/>人間による PR `Request changes` 送信時、手直し回数が `maxReviewIterations` 以内のとき | **`pr-reviser.md`** | ワークスペース編集エージェント | PR の `Request changes` 指摘（全体レビュー・インラインコメント）と Issue 仕様に基づき、コードを修正しテストを更新する。 |
| **`revise-pr.yml`**（修正＆品質ゲート通過・Push 直後）<br/>または **`implementer.yml`**（レビュー手直し中の `Wait` から再開し Push した直後） | **`revision-summarizer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | レビュー指摘に対して何をどう直したかの全体修正サマリーと、各インラインスレッドへの返信文を生成する。 |
| **`approve-release.yml`**<br/>PR `Approve` 後の自動 `git rebase` で競合が発生し、競合ファイルに保護パスが含まれないとき | **`conflict-resolver.md`** | ワークスペース編集エージェント | ベースブランチ更新時の Git リベース競合（保護パス以外）について、両変更の意図を整合させてコンフリクトを解消する。 |
| **`deploy-and-loop.yml`**<br/>AI タスクのリリース完了後（または `discover_only: true` 手動実行時）で、起票クォータ内のとき | **`issue-discoverer.md`** | 読み取り専用ツール<br/>＋ 構造化 JSON | `focusAreas` のコードと直近 Issue を調査し、重複しない次の自律改善 Issue 候補（タイトル）を1件発見・提案する。 |

---

## 2. 基本の流れ

カンバンは 8 つのステータスで管理します。

- **子 Issue / 親のない単体 Issue** は **`Release`** が終了（完了）です。
- **複数タスクを束ねる親 Issue（`Project`）** は、統合ブランチ `ai/project-<親Issue番号>`（既定値。`branches.projectBase` で変更可）上に子 Issue の PR を積み上げ、すべての子 Issue が `Release` になると統合 PR（統合ブランチ → ベースブランチ）が作られます。**人がこの統合 PR をレビューしてマージした時点**（または親 Issue の手動クローズ時）で **`Done`** になり完了します。

```mermaid
flowchart LR
    PRJ["Project"] -->|"🤖 AI付与で子Issue分割"| B["Backlog"]
    B -->|"👤 AI + status:ready"| RD["Ready"]
    RD -->|"🤖領域"| IP["InProgress"]
    IP -->|"🤖 PR作成 / 修正Push"| IR["InReview"]
    IR -->|"👤 Request changes"| IP
    IR -->|"👤 Approve"| REL["Release (タスク完了)"]
    PRJ -->|"🤖 全子IssueがRelease到達"| IPR{{"統合PR (ai/project-N → ベース)"}}
    IPR -->|"👤 統合PRをレビューしてマージ"| DN["Done (Project完了)"]
    REL -.->|"↺ 次Issue起票"| B

    PRJ -.->|"⚠️ 要判断"| W["Wait"]
    RD -.->|"⚠️ 要判断 / 人間領域"| W
    IP -.->|"⚠️ 失敗"| W
    IR -.->|"🛑 違反 / 手直し上限 / 競合解消不可"| W
    REL -.->|"❌ 疎通失敗"| W
    W -.->|"👤 コメント回答 + status:ready"| RD
```

### 1つの Issue（または Project）が完了するまで

| # | 誰が | やること | ステータス |
| :---: | :---: | :--- | :--- |
| 0 | 👤🤖 | （大きな開発の場合）`status:project` 付きで親 Issue を作り `AI` を付ける → AI が規約内で `InReview` まで進める複数の子 Issue（Sub-issues）に自動分割し、統合ブランチ `ai/project-<親Issue番号>` をベースブランチから作成（親 Issue 本文の分割セクションに「統合 PR: 未作成」行を追記） | `Project` → 子は `Backlog` |
| 1 | 👤 | （単体タスクの場合）本文を空にして Issue を作り（補足内容はコメントに書き）、`AI` ラベルを付ける | `Backlog` |
| 2 | 🤖 | コードと Issue コメントを読んで、仕様・受け入れ条件を Issue 本文に追記。`status:backlog` と影響度（Impact）・深刻度（Severity）のラベルも付ける | `Backlog` |
| 3 | 👤 | 内容を確認し、`status:ready` ラベルを付ける（`AI` ラベルは付いたまま） | `Ready` |
| 4 | 🤖 | ブランチ `ai/issue-<番号>`（既定値。`branches.issue` / `branches.childIssue` で変更可）で実装し、lint / typecheck / build / test を実行 | `InProgress` |
| 5 | 🤖 | PRを作って `AI` ラベルを付け、レビュアーを指定（親 `Project` の統合ブランチがある子 Issueは、PRの base が `ai/project-<N>` になる）。Issueの受け入れ条件にチェックを入れ、Issueの先頭に PRリンクを追加 | `InReview` |
| 6 | 🤖 | 差分をチェック（[3. 安全のための仕組み](#3-安全のための仕組み)）。問題なければ PRに `auto-release:eligible` ラベルを付ける | `InReview` |
| 7 | 👤 | PRをレビューする。<br/>・**Request changes** → AI が指摘を読んで修正し、修正サマリーを PR に返信（インライン指摘にはスレッド返信）したうえで再レビューを依頼（最大 `guardrails.maxReviewIterations` 回。デフォルト3回）<br/>・**Approve** → 次へ | `InReview` |
| 8 | 🤖 | PRを Squash Merge する（子 Issueの PRは統合ブランチへマージ） | `Release` |
| 9 | 🤖 | マージ後にスモークテストを実行し、通過したら対象 Issueを完了クローズ（次の改善案も起票）。統合ブランチへのマージではデフォルトブランチ向けの自動クローズが働かないため、子 Issueは明示的にクローズする | `Release` |
| 10 | 🤖 | 親 `Project` に紐づく子 Issueがすべて `Release` になったら、統合 PR（`ai/project-<N>` → ベースブランチ）を作成してレビュアーを指定し、親 Issue 本文の「統合 PR: 未作成」行を PR 番号・URL に置き換え | `Project` |
| 11 | 👤 | 統合 PRをレビューしてマージする → 親 `Project` が `Done` へ移動し完了クローズ | `Done` |

**途中で問題が起きたら**、AI は `Wait` に移して Issueに理由をコメントします。人が Issueコメントで回答し、`status:ready` を付け直すと、そのコメントを読んだうえで AI が再開します。レビュー手直し中に `Wait` へ移った場合は、既存 PRのブランチを引き継いで未対応のレビュー指摘を反映し、修正サマリーとインライン指摘への返信を PRに投稿してレビューを再依頼します。

### ステータスごとの詳細

| ステータス | 動かす人 | きっかけ | 何が起きるか（ワークフロー） |
| :--- | :---: | :--- | :--- |
| **`Project`** | 👤🤖 | `status:project` を付ける（＋ `AI`） | 複数の子 Issueを束ねる親単位。`AI` ラベルを付けると、ガードレールに引っかからず `InReview` まで進める粒度で複数の子 Issue（Sub-issues）を自動起票し、統合ブランチ `ai/project-<N>` を作成（`project-decomposer.yml`）。子 Issueの PRはこの統合ブランチ向けに作られ、全子 Issueが `Release` になると統合 PRが作られます。 |
| **`Backlog`** | 👤🤖 | 本文未記載の Issue への `AI` ラベル付与 | Issue 作成時は GitHub Projects v2 のビルトイン Workflows でカンバンの `Backlog` に自動追加されます（この時点では AI は動きません）。本文が空（または HTML コメントのみ）でステータス未設定（または `status:backlog`）の Issue に `AI` ラベルを付けると、AI がコードや Issue コメントを読み、仕様・受け入れ条件・Impact / Severity を Issue 本文に追記します（`spec-writer.yml`。すでに人が本文を書いている場合は上書きしません）。判断が必要でも `Wait` へは移さず `Backlog` のまま、本文のバナーと `human-decision-required` ラベルで知らせます（本文が空の Issue は本文を上書きせず、理由・注意を Issue コメントで追記します）。 |
| **`Ready`** | 👤 | `AI` + `status:ready` を付ける | `AI` ラベル付きの Issueだけ実装を開始（`implementer.yml`）。開始前に `human-decision-required` ラベルの有無とリスク表をチェックし、ラベルが残っているかリスク表で不可なら `Wait` へ。`AI` ラベルがなければカンバンの同期だけ行います。 |
| **`InProgress`** | 🤖 | 実装開始 / Request changes | 実装（またはレビュー指摘の修正）と lint / typecheck / build / test（`implementer.yml` / `revise-pr.yml`）。 |
| **`InReview`** | 🤖 | PR作成・更新 | PR作成、レビュアー指定、受け入れ条件の更新、差分チェック。結果は Issueに記録し、合格なら PRに `auto-release:eligible`（`review-gate.yml`）。 |
| **`Release`** | 🤖👤 | 人が PRを Approve / 子・単体 Issueの Close | **子 Issueおよび親のない Issueの完了状態**。Squash Merge（`approve-release.yml`）後、スモークテスト通過で完了クローズ（`deploy-and-loop.yml`）。 |
| **`Wait`** | 🤖 | 問題発生 / `status:wait` を付ける | 人の判断待ち。理由を Issueにコメントします（下記参照）。 |
| **`Done`** | 🤖👤 | 統合 PRのマージ / Project を Close | **Project（親 Issue）の完了状態**。人が統合 PRをレビューしてマージするか、親 Issueを Close すると `Done` に移ります。 |

`Wait` になる主なケース（`Backlog` の Issue は `Wait` へ移さず、`Ready` 以降でのみ移します）:

- `human-decision-required` ラベル（仕様があいまいで人の判断が必要）が残ったまま `AI` + `status:ready` を付けた
- リスク表で「人が対応すべき」と判定された
- lint / test などが失敗した
- 触ってはいけないファイルを変更した、または変更量が上限を超えた
- Request changes による修正が上限回数を超えた
- マージ時の競合を自動で解消できなかった
- リリース後のスモークテストが失敗した

> [!NOTE]
> **Issueの作り方は2通りあります**
> - **AI に仕様を書かせる場合**: 本文は空のまま（ステータスラベルも不要）で Issue を作成し、補足したい背景や要件があれば **Issue コメント** に書いたうえで **`AI` ラベル**を付けてください。AI が仕様を追記し、`status:backlog` と Impact / Severity ラベルを付けたのを確認してから `status:ready` を付けます（最初から `status:ready` を付けると仕様追記の対象外になり Gate 1 で止まります）。
> - **最初から自分で仕様を書く場合**: Issueテンプレート `.github/ISSUE_TEMPLATE/task-spec.md` を使ってください。AI は仕様を上書きせず、書かれた内容をそのまま使います。

---

## 3. 安全のための仕組み

AI が危ない変更をしないよう、**実装前**と **PR作成後**の2回チェックします。どのチェックも `.github/ai-loop.config.json` の `guardrails` で緩めたり、厳しくしたり、無効にしたりできます。

### リスク表

Issueには **Impact（システムへの影響の大きさ）** と **Severity（機能・ビジネス上の深刻さ）** をそれぞれ Low / Medium / High で付けます。その組み合わせで AI に任せるかどうかが決まります。

| Impact ＼ Severity | **Low** | **Medium** | **High** |
| :---: | :---: | :---: | :---: |
| **Low** | 🤖 **AI** | 🤖 **AI** | 👤 **人間** |
| **Medium** | 🤖 **AI** | 👤 **人間** | 👤 **人間** |
| **High** | 👤 **人間** | 👤 **人間** | 👤 **人間** |

（デフォルト設定。`guardrails.riskMatrix` で変更できます）

### チェック①: 実装を始める前（`guardrails.gate1`）

- IssueのImpact × Severityが上の表で「人間」なら、実装せずに `Wait` へ移します。
- Impact / Severity のラベルが付いていない場合も `Wait` へ移します。
- 無効にしたいとき: チェック自体を止めるなら `gate1.enabled: false`、ラベルなしでも進めたいなら `gate1.requireRiskLabels: false`。
- 仕様書作成・Project 分割時の見積もり基準として `gate1.maxChangedLines`（デフォルト 400 行）を使います。見込みの変更行数がこれを超える場合は Impact / Severity を上げ、Project の子 Issue はこの行数以内に分割します。

> [!NOTE]
> 変更行数の上限は関門ごとに別々に設定でき、常に **`gate1.maxChangedLines` <= `gate2.maxChangedLines`** となるよう正規化されます。`gate1` が `gate2` より大きい場合や、`gate2` に上限があるのに `gate1` が無制限（`null` / `0`）の場合は、`gate1` を `gate2` の値に切り詰めます。`gate1` を省略すると `gate2` の値を使います。たとえば `gate1: 400` / `gate2: 500` とすれば「見積もりは 400 行以内、実際の差分は 500 行まで許容」という運用ができます。

### チェック②: PRを作った後（`guardrails.gate2`）

実際の差分を見て、次のどれかに当てはまれば PRに `auto-release:blocked` を付け、Issueを `Wait` へ移します。

| チェック内容 | デフォルト | 無効にするには |
| :--- | :--- | :--- |
| **触ってはいけないファイルを変更した**（DB マイグレーション、認証まわり、Dockerfile、`.github/**`、`package.json`、ロックファイルなど） | `protectedGlobs` に列挙 | `[]`（空配列） |
| **変更ファイル数が多すぎる** | 12 ファイルまで（`maxChangedFiles`） | `null` または `0` |
| **変更行数が多すぎる** | 400 行まで（`gate2.maxChangedLines`。未指定なら旧キー `maxChangedLines`） | `null` または `0` |
| **既存のテストを消した**（テストファイルの削除、`it()` / `test()` の数が減った） | 禁止（`forbidTestDeletion: true`） | `false` |
| **差分を見直すとリスクが高かった**（AI が差分からImpact × Severityを付け直し、リスク表で判定） | 有効（`checkRiskMatrix`） | `false` |
| **Issueの仕様からずれている** | 有効（`checkSpecAlignment`） | `false` |

チェック② をまるごと止めるときは `gate2.enabled: false` にします。

---

## 4. その他の挙動

- **`AI` ラベルが付いた Issueだけが対象**
  `AI` ラベル（名前は `aiLabel` で変更可）がない Issueには、どのステータスにしても AI は手を出しません。カンバンの同期だけ行います。

- **ラベル → カンバンの一方向で自動同期する**
  - ステータスは `status:*` ラベルだけで変更します（ラベルが唯一の正です）。誰がいつ変えたかが Issueの履歴に残るためです。
  - カンバン（GitHub Projects v2）は表示専用で、ラベル変更・Issue Close 時に `kanban-sync.yml` がラベル → カンバンの一方向でのみ反映します（カンバン側の状態を読み取ったり、カード移動をラベルへ逆同期したりはしません）。
  - Projects v2 標準の Workflows（`Item closed` / `Pull request merged` / `Pull request linked to issue` / `Auto-close issue` / `Code review approved` / `Code changes requested` / `Item reopened`）は **OFF** にしてください。ON のままだとカンバンのステータスを独自に書き換えたり Issue を自動で Close したりして、AI ループが設定した `Release`（単体・子 Issue の完了）や `Wait`（エラー時の退避）が上書きされます。必須で ON にするのは `Auto-add to project` と `Item added to project`（Status: Backlog）の2つだけです（`Auto-add sub-issues to project` は ON のままで構いません。[Step 3](#step-3-ラベルとカンバンの作成) を参照）。
  - `status:*` ラベルが2つ付いた場合は、後から付けた方だけを残します。`impact:*` / `severity:*` も同じです。
  - Issueを Close すると、子 Issue・親のない通常 Issueは `status:release`（`Release`）に、`Project`（親 Issue）は `status:done`（`Done`）に移ります。
  - `Project` にある親 Issueの子 Issueがすべて `Release` になると、統合ブランチ（既定: `ai/project-<N>`）があれば統合 PRが作られ、人がその統合 PRをマージした時点で親 Issueが `Done` に移ります。統合ブランチがなければ、親 Issueは即 `Done` に移ります。

- **Project は統合ブランチ上で開発する**
  親 `Project` を分割すると、ベースブランチから統合ブランチ `ai/project-<親Issue番号>` が作られます。子 Issueのブランチ `ai/issue-<番号>` はこの統合ブランチから作られ（ブランチ名は [`branches.*`](#ブランチ命名と-pr-テンプレート) で変更できます）、PRもこの統合ブランチ向けに作られるため、子 Issueの変更はデフォルトブランチに直接入らず統合ブランチ上に順に積み上がります。統合ブランチへのマージでは `Closes #<番号>` による自動クローズが働かないため、子 Issueは AI が明示的にクローズします。最後に統合 PRを人がまとめてレビューしてマージします。

- **PR同士の競合を自動で解消する**
  複数の PRを並行で進めていて、Approve 時にベースブランチが進んでいた場合は、1つずつ順番に最新のベースブランチへリベースします。競合があれば AI が解消し（触ってはいけないファイルは除く）、テストとチェック② をやり直してからマージします。解消できなければ、理由と競合ファイルを書いて `Wait` へ移します。

- **Issueコメントの指示を AI が読む**
  `Wait` への回答や追加の指示を Issueコメントに書けば、AI は次の作業（仕様作成・実装・チェック・修正）でそれを参考にします。Issue本文を書き直す必要はありません。レビュー対応の途中で `Wait` から再開した場合も、どの指摘にどう対応したかを PRに返信します。Bot の自動コメントは読み飛ばします。

- **`pnpm` / `yarn` だけでなく `npm` リポジトリにもそのまま対応**
  `packageManager` に `"pnpm@10.11.0"` や `"yarn@4.5.0"` を指定した場合は Corepack でバージョンを揃えて実行し、`"npm"`（または `"npm@..."`）を指定した場合は Corepack を自動でスキップして Node.js 同梱の `npm` で `commands.install` を実行します。また、ビルドや Linter が不要なプロジェクトでは `commands.lint: ""` / `commands.build: ""` のように空文字にすると自動でスキップされます。

- **依存関係と Claude Code CLI のキャッシュ**
  各 Reusable Workflow（`reusable-*.yml`）では `src/stages/resolve-cache.ts` が `CacheLogic`（`src/logic/implement/CacheLogic.ts`）を呼び出し、ロックファイル（`pnpm-lock.yaml` / `yarn.lock` / `package-lock.json`）が存在する場合はパッケージマネージャのストア・キャッシュを `actions/cache` で保存・復元します（ロックファイルが無いリポジトリでは自動でスキップしエラーになりません）。あわせて環境変数 `AI_LOOP_CLAUDE_CLI_PREFIX` のディレクトリを `actions/cache` で週次キャッシュし、キャッシュヒット時は Claude Code CLI の再インストールを省略します（未指定時は従来の `npm install -g`）。

- **フォーマッタによる関係ない差分を除外する**
  Biome / Prettier などのフォーマッタは、AI が触っていないファイルまで書き換えることがあります。これを防ぐため、作業前にベースブランチで `commands.lint` を実行して既存の差分を記録しておき、AI が編集していないファイルの差分はコミット前に元に戻します。関係ない設定ファイルが変わってチェック② に引っかかる、ということを防げます。

- **GitHub API の一時的なエラーは自動でリトライする**
  レート制限（`403` / `429`）、サーバーエラー（`5xx`）、ネットワーク切断などは、待ち時間を少しずつ延ばしながら自動で再実行します。

---

## 5. ディレクトリ構成

TypeScript は `tsx`（InversifyJS デコレータ対応）で直接実行します。ビルドは不要です。
エンジン内部は独立した **`core/`（VO・DTO・定数・エラー/結果型・共通ユーティリティ）** と **`src/` 配下の 6 レイヤー（`router` / `handler` / `presenter` / `client` / `repository` / `logic`）＋ 起動シム `stages/`** で構成され、各レイヤーは `interfaces/I*.ts`（抽象）と `implement/*.ts`（`@injectable()` 具象）に分離して Composition Root（`src/di.config.ts`）で依存性逆転（DIP）結合しています。
また、このリポジトリ自身にも呼び出し用ワークフロー（8本）と `.github/ai-loop.config.json`・`CLAUDE.md` を配置し、自身の開発に適用しています（`reusable-*.yml` と呼び出し用 `*.yml` は同一 `.github/workflows/` 内で共存します）。

### 5.1 レイヤー構成と依存方向

矢印は「呼び出す／参照する」向きです。各レイヤーの具象（`implement/*.ts`）は他レイヤーの `interfaces/I*.ts` だけを参照し、具象同士の結合は Composition Root（`src/di.config.ts`）に集約しています。
`core/` は全レイヤーから参照できますが、`core/` から `src/` へは依存しません。`router`（`WorkflowContextLoader` / `WorkflowRouter`）は `IClientRunContext` でイベントペイロードと設定ファイルを優先利用して VO/DTO を組み立て、イベントに含まれない関連情報（過去コメント・リンク先 Issue・PR レビュー履歴・兄弟 Sub-issues 等）だけを `IClient*Api` 経由で補完します（カンバン状態は読み取りません）。`logic` は外部 I/O（FS / HTTP / Shell / `process.env`）を一切持たない純粋判定層で、外部への書き込み整形は `presenter`、Claude との通信は `repository`（Claude Code CLI / Anthropic OIDC）だけが行います。

外部トラッカー（GitHub REST / GraphQL）と CI 実行環境（`$GITHUB_EVENT_PATH` / `GITHUB_*` 環境変数）への直接アクセスは **`client` 層（`src/client/`）** に閉じ込めており、次の規約を設けています。

- **命名規約（`Client*` / `IClient*` / `GitHub*`）**: クライアント非依存のインターフェースと DTO には `IClient*` / `Client*` プレフィックス（`src/client/interfaces/IClient*.ts`、`core/entities/dto/ClientDto.ts`）を付け、GitHub 依存の具象クラスには `GitHub*` プレフィックス（`src/client/implement/GitHub*.ts`）を付けます。
- **参照制限**: `router` と `presenter` は `IClient*` インターフェースと `Client*` DTO だけに依存し、`GitHubHttpClient`（および `IGitHubHttpClient` / `GitHubHttpError`）を参照してよいのは `src/client/implement/**` と Composition Root（`src/di.config.ts`）だけです。
- **対象外**: ハンドラ内の Git シェルコマンド（`git fetch` / `rebase` / `diff` / `commit` / `push` 等）は client 層には移しません。

```mermaid
block-beta
    columns 3

    WF["reusable-*.yml"] space GH[("GitHub API / Actions Env")]
    space:3
    STAGES["src/stages/*.ts<br/>(薄い起動シム)"] space CLIENT["client<br/>IClient* / GitHub*"]
    space:3
    DI["src/di.config.ts<br/>(Composition Root)"] space:2
    space:3
    ROUTER["router<br/>WorkflowRouter / WorkflowContextLoader"] space PRESENTER["presenter<br/>Issue / PullRequest / Kanban / ActionOutput"]
    space:3
    space HANDLER["handler<br/>*Handler (10)"] LOGIC["logic<br/>*Logic (純粋関数・I/O なし)"]
    space:3
    space REPOSITORY["repository<br/>ClaudeRepository / OidcAuthProvider"] space
    space:3
    space CLAUDE[("Claude Code CLI / Anthropic OIDC")] space

    WF --> STAGES
    STAGES -- "runWorkflowStage(stage)" --> DI
    DI -- "interfaces/I*.ts と implement/*.ts を結合" --> ROUTER
    ROUTER --> HANDLER
    HANDLER --> LOGIC
    HANDLER --> PRESENTER
    HANDLER --> REPOSITORY
    ROUTER -- "現在状態の取得 (IClient*)" --> CLIENT
    PRESENTER -- "外部状態の更新 (IClient*)" --> CLIENT
    CLIENT -- "REST / GraphQL / GITHUB_*" --> GH
    REPOSITORY --> CLAUDE
```

### 5.2 実行シーケンス（例: `write-spec`）

9 本の stage はすべて同じ構造で、`WorkflowRouter.run()` が stage 名に応じた Context DTO を `WorkflowContextLoader`（`IClientRunContext` のイベント優先読み取り＋不足分のみ `IClient*Api` 補完）で組み立て、対応する Handler へ振り分けます。代表例として空本文の Issue に `AI` ラベルが付与されたときの spec-writer（`WriteSpecHandler`）の流れを示します（エラー時は `postComment` と `human-decision-required` ラベル付与を行い `Backlog` のまま停止します）。

```mermaid
sequenceDiagram
    autonumber
    participant Caller as 呼び出し側 spec-writer.yml
    participant Reusable as reusable-spec-writer.yml
    participant Stage as src/stages/write-spec.ts
    participant DI as src/di.config.ts
    participant Router as WorkflowRouter
    participant Loader as WorkflowContextLoader
    participant Handler as WriteSpecHandler
    participant Logic as RiskLogic
    participant Repo as ClaudeRepository
    participant Presenter as IssuePresenter / KanbanPresenter
    participant Client as IClient* (GitHub*)
    participant GH as GitHub API / Actions Env
    participant Claude as Claude Code CLI

    Caller->>Reusable: uses (workflow_call)
    Reusable->>Stage: tsx src/stages/write-spec.ts
    Stage->>DI: runWorkflowStage("write-spec")
    DI->>Router: createContainer() & run("write-spec")
    Router->>Loader: loadWriteSpecContext()
    Loader->>Client: イベント読み取り / 不足情報の補完 (IClientRunContext / IClient*Api)
    Client->>GH: GITHUB_EVENT_PATH / REST・GraphQL
    Loader-->>Router: WriteSpecContextDto
    Router->>Handler: handle(ctx)
    Handler->>Logic: evaluateSpecWriteEligibility()
    Logic-->>Handler: eligible
    Handler->>Presenter: syncIssueKanban(Backlog)
    Presenter->>Client: resolveBoard() / updateSingleSelectField()
    Client->>GH: Projects v2 Status 更新
    Handler->>Repo: runJson("spec-writer.md", CLAUDE_TOOLS_READONLY)
    Repo->>Claude: OIDC 認証 + claude -p (JSON 推論)
    Claude-->>Repo: 仕様 JSON
    Repo-->>Handler: impact / severity / 仕様セクション
    Handler->>Logic: normalizeImpact() / normalizeSeverity()
    Handler->>Loader: ctx.reloadLatestState()
    Loader->>Client: getIssue()
    Client->>GH: 推論完了後の最新 Issue を再取得
    Handler->>Logic: evaluateSpecWriteEligibility() (再判定)
    Handler->>Presenter: renderSpecBody() → updateIssueBody()
    Presenter->>Client: updateBody()
    Client->>GH: Issue 本文を更新
    Handler->>Presenter: syncIssueKanban(targetStatus, impact, severity)
    Presenter->>Client: updateSingleSelectField()
    Client->>GH: Status / Impact / Severity 更新
    Handler-->>Router: LogicResult
    Router-->>DI: LogicResult (失敗時はログ出力・exit 1)
```

### 5.3 ディレクトリツリー

```text
ai-loop-workflows/
├── .github/
│   ├── ai-loop.config.json            # このリポジトリ自身のドッグフーディング設定
│   ├── scripts/                       # このリポジトリ自身のラベル・カンバン・スモークテスト
│   ├── ISSUE_TEMPLATE/                # このリポジトリ自身の Issueテンプレート
│   └── workflows/                     # 再利用ワークフロー（8本）＋ 自己呼び出し用（8本）
│       ├── reusable-kanban-sync.yml       # ラベル変更・Close → カンバンに反映
│       ├── reusable-project-decomposer.yml # Project + AI: 複数子Issueへ自動分割
│       ├── reusable-spec-writer.yml       # Backlog: 仕様を書く
│       ├── reusable-implementer.yml       # Ready → InProgress → InReview: 実装して PR作成
│       ├── reusable-review-gate.yml       # InReview: 差分チェック
│       ├── reusable-revise-pr.yml         # Request changes → 修正
│       ├── reusable-approve-release.yml   # Approve → マージ
│       ├── reusable-deploy-and-loop.yml   # Release: スモークテスト・完了クローズ・次の Issue起票
│       └── {kanban-sync,project-decomposer,spec-writer,implementer,review-gate,revise-pr,approve-release,deploy-and-loop}.yml
│
├── core/                              # 独立 Core 基盤（src/ への依存禁止）
│   └── entities/
│       ├── vo/                        # ValueObject 基底・IssueNumber / BranchName / KanbanStatus 等のドメイン VO
│       ├── dto/                       # レイヤー間受け渡し用の VO ベース DTO・トラッカー非依存の Client* DTO（ClientDto.ts）
│       ├── constants/                 # ラベル名・色・既定ガードレール・Claude CLI 設定等の定数
│       ├── errors/                    # AppError / ErrorCode / LogicResult<T>
│       └── utility/                   # GitHubHttpClient（client/implement と di.config.ts 専用）・TemplateRenderer・ShellExecutor・Paths
│
├── src/                               # InversifyJS DI によるレイヤードエンジン実装
│   ├── DITypes.ts                     # DI サービス識別子（Symbol.for）
│   ├── di.config.ts                   # Composition Root（createContainer / runWorkflowStage: 全 I* と具象 implement/* の結合と起動）
│   ├── router/                        # 起動受付層（IClientRunContext / IClient*Api でイベント＋関連情報補完 → VO 入り DTO 構築 → Handler ディスパッチ）
│   │   ├── interfaces/                # IWorkflowContextLoader, IWorkflowRouter
│   │   └── implement/                 # WorkflowContextLoader, WorkflowRouter
│   ├── handler/                       # ワークフロー進行制御層（全体オーケストレーション）
│   │   ├── interfaces/                # IAdvanceParentProjectHandler ほか全 10 Handler インターフェース
│   │   └── implement/                 # SyncKanban / DecomposeProject / WriteSpec / Implement / EvaluateGate / RevisePr / PromoteRelease / DeployAndDiscover / ResolveCache 等
│   ├── presenter/                     # 外部変更・表示整形層（テンプレート整形 ＋ IClient* 経由の Issue / PR / ボード / 出力更新）
│   │   ├── interfaces/                # IIssuePresenter, IPullRequestPresenter, IKanbanPresenter, IActionOutputPresenter
│   │   └── implement/                 # IssuePresenter, PullRequestPresenter, KanbanPresenter, ActionOutputPresenter
│   ├── client/                        # 外部トラッカー・実行基盤接続層（IClient* 抽象と GitHub* 具象に API / GraphQL / GITHUB_* 環境変数を隔離）
│   │   ├── interfaces/                # IClientIssueApi, IClientPullRequestApi, IClientLabelApi, IClientBoardApi, IClientRunContext
│   │   └── implement/                 # GitHubIssueApi, GitHubPullRequestApi, GitHubLabelApi, GitHubProjectBoardApi, GitHubActionsRunContext
│   ├── repository/                    # AI エージェント実行・認証層（Anthropic OIDC / Claude Code CLI）
│   │   ├── dto/                       # InternalClaudeInvocationDto
│   │   ├── interfaces/                # IOidcAuthProvider, IClaudeRepository
│   │   └── implement/                 # OidcAuthProviderImpl, ClaudeRepositoryImpl
│   ├── logic/                         # 純粋ドメイン判定層（外部 I/O 非依存）
│   │   ├── interfaces/                # IConfigLogic, IBranchLogic, ICacheLogic, IDiffGuardrailLogic, IRiskLogic, IKanbanLogic, IProjectLogic, IPrMergeLogic
│   │   └── implement/                 # 設定正規化・ブランチ命名・キャッシュ計画・差分ガードレール・リスクGate・カンバン・Project・PRマージ判定
│   └── stages/                        # Reusable Workflows から呼ばれる薄い起動シム（di.config.ts の runWorkflowStage に委譲・全 9 本）
│       └── {sync-kanban,decompose-project,write-spec,implement,evaluate-gate,revise-pr,promote-release,deploy-and-discover,resolve-cache}.ts
│
├── prompts/                           # Claude Code へのプロンプト（9本）
│   ├── project-decomposer.md          # Project をガードレール適合粒度の複数子 Issueに分割する
│   ├── spec-writer.md                 # 仕様を書く
│   ├── implementer.md                 # 実装する
│   ├── acceptance-checker.md          # 受け入れ条件を確認する
│   ├── review-judge.md                # 差分のリスク・仕様とのずれを確認する
│   ├── pr-reviser.md                  # レビュー指摘を修正する
│   ├── revision-summarizer.md         # レビュー修正サマリーとインライン返信を生成する
│   ├── conflict-resolver.md           # マージの競合を解消する
│   └── issue-discoverer.md            # 次の改善案を探す
│
├── templates/
│   ├── github/                        # AI が作る Issue/ PRの本文テンプレート
│   │   ├── issue/spec-body.md
│   │   ├── issue/review-gate-comment.md
│   │   ├── pull-request/body.md
│   │   └── pull-request/project-body.md
│   └── caller-repo/                   # プロダクト側にコピーするファイル一式
│       ├── .github/ISSUE_TEMPLATE/    # Issueテンプレート
│       ├── .github/ai-loop.config.json
│       ├── .github/workflows/*.yml    # 呼び出し用ワークフロー（8本）
│       ├── .github/scripts/setup-board.sh   # カンバン作成（8ステータス）
│       ├── .github/scripts/setup-labels.sh  # ラベル作成（19個）
│       ├── .github/scripts/smoke-test.sh    # スモークテストのひな形
│       └── CLAUDE.md                  # Claude Code 向けの開発ルールのひな形
├── CLAUDE.md                          # このリポジトリ自身の Claude Code 開発ルール
└── tests/                             # 単体テスト・DI アーキテクチャ制約テスト（node --import tsx --test）
```

---

## 6. 導入手順

プロダクトのリポジトリ（`<product-org>/<product-repo>`）に導入する手順です。Step 1〜7 を順番に進めてください。

> [!TIP]
> リポジトリとカンバンは **GitHub Organization の下**に置くのがおすすめです（Free プランで OK）。Org の下なら GitHub App にカンバンの権限を付けられるので、個人の PAT を発行せずに済みます。個人アカウントで使う場合は、この章の最後の補足を見てください。

### Step 1. Actions の権限確認とファイルのコピー

1. プロダクト側Orgの **Settings > Actions > General** を開き、**Allow all actions and reusable workflows** が選ばれていることを確認します（他のOrgのワークフローを呼び出すため）。
2. このリポジトリの [`templates/caller-repo/`](./templates/caller-repo) をプロダクトのリポジトリにコピーします。

```bash
cp -R path/to/ai-loop-workflows/templates/caller-repo/. /path/to/your-product-repo/
chmod +x /path/to/your-product-repo/.github/scripts/*.sh
```

コピーされるファイル:

| ファイル | 動くタイミング |
| :--- | :--- |
| `.github/workflows/kanban-sync.yml` | ラベル変更・IssueClose |
| `.github/workflows/project-decomposer.yml` | `AI` + `status:project` を付けたとき |
| `.github/workflows/spec-writer.yml` | 本文未記載（ステータス未設定 / `status:backlog`）の Issue への `AI` ラベル付与 |
| `.github/workflows/implementer.yml` | `AI` + `status:ready` を付けたとき |
| `.github/workflows/review-gate.yml` | `AI` ラベル付き、または `ai/issue-*` ブランチの PR作成・更新（`AI` ラベルのない統合 PR は対象外） |
| `.github/workflows/revise-pr.yml` | PRに Request changes |
| `.github/workflows/approve-release.yml` | PRを Approve |
| `.github/workflows/deploy-and-loop.yml` | デフォルトブランチへの push・手動実行（`discover_only` で次の Issue 起票のみ） |
| `.github/ISSUE_TEMPLATE/{task-spec.md,config.yml}` | Issueテンプレート |
| `.github/ai-loop.config.json` / `.github/scripts/*.sh` / `CLAUDE.md` | 設定・スクリプト・開発ルール |

> [!NOTE]
> - デフォルトブランチが `develop` 以外（`main` など）の場合は、`deploy-and-loop.yml` の `on.push.branches: [develop]` を書き換えてください。
> - このリポジトリを fork して使う場合は、各ワークフローの `uses:` と `orchestrator-repo:` を書き換えてください。

### Step 2. プロダクト用の設定（3ファイル）

1. **`.github/ai-loop.config.json`**（詳しくは [7. 設定リファレンス](#7-設定リファレンス)）
   - `board.owner`: プロダクト側の Org 名
   - `packageManager` / `nodeVersion` / `commands`: install / lint / typecheck / build / test / smokeTest のコマンド（不要なステップは `""` にすればスキップされます）
   - `guardrails.protectedGlobs`: AI に触らせたくないファイル（DB マイグレーション、認証まわり、スキーマ定義、`.github/**`、ロックファイルなど）
   - `reviewers`: PRのレビュアー（GitHub ユーザー名）
   - `branches` / `pullRequest`: 作業ブランチ名と PR タイトル・本文テンプレート（省略時は既定値。[ブランチ命名と PR テンプレート](#ブランチ命名と-pr-テンプレート) を参照）
   - `loop.focusAreas`: リリース後に AI が改善案を探すディレクトリ
2. **`CLAUDE.md`**: アーキテクチャ、ディレクトリの役割、コーディング規約、テスト方針など、Claude Code に守ってほしいルールを書きます。
3. **`.github/scripts/smoke-test.sh`**: リリース後の動作確認（ビルド・テスト確認やコンテナ起動・`/health` チェックなど）を書きます。失敗（終了コードが 0 以外）すると Issueが `Wait` に移ります。

> [!IMPORTANT]
> **`npm` を使うプロダクトでのロックファイルの注意点**
> `packageManager: "npm"` にする場合は、**`package-lock.json` をリポジトリにコミットし、`commands.install` を `"npm ci"` にしてください**。`package-lock.json` が未コミットのまま `"npm install"` にすると、ジョブ実行中にロックファイルが新規生成されてコミットに混ざり、`protectedGlobs`（`package-lock.json`）違反としてチェック② で `Wait` に止まってしまいます。

### Step 3. ラベルとカンバンの作成

`gh` CLI でラベル19個とカンバン（8ステータス）を作成します。
通常の `gh auth login` 直後はカンバン操作に必要な **`project` スコープ**が付いていないため、先に `gh auth refresh` で追加してから実行してください。

```bash
cd /path/to/your-product-repo

# 0. gh CLI に project スコープを追加（初回のみ・ブラウザが開くので承認します）
# ※ 承認画面に <product-org> が表示された場合は横の「Grant」も押してください
gh auth refresh -h github.com -s project

# 1. ラベル19個を作成
bash .github/scripts/setup-labels.sh <product-org>/<product-repo>

# 2. カンバンを作成してリポジトリにリンク、8ステータス＋Impact/Severity・Boardビューを設定（ビルトインWorkflowsの状態も監査）
bash .github/scripts/setup-board.sh <product-org>/<product-repo>

# 3. （Web UI でビルトイン Workflows を設定したあと）ON/OFF 設定漏れ・競合がないか監査のみ実行
bash .github/scripts/setup-board.sh --check-workflows <product-org>/<product-repo>
```

- `setup-board.sh` が最後に表示する `projectNumber`（例: `1`）を、`.github/ai-loop.config.json` の `board.projectNumber` に書きます（`null` のままでもリンクされたカンバンを自動検出しますが、Org 内に複数カンバンがある場合は番号を固定するのが確実です）。`board.projectNumber` は 1 以上の整数、または `"3"` のような正の整数を表す数値文字列のみ有効で、0・負数・小数・数字以外の値は `null`（自動検出）として扱われます。
- `setup-board.sh` は Status 列で並ぶ **Board レイアウトのビュー（既定名 `Kanban`、環境変数 `BOARD_VIEW_NAME` で変更可）** を REST API で自動作成します。Board ビューが既にあれば作成をスキップするため、再実行しても重複しません。
- API 未対応や権限不足でビューを作れなかった場合は、警告を出して正常終了します。その場合はプロジェクトを開いて **"+ New view" → "Board"** で手動追加してください。
- **`setup-board.sh` でスクリプト化されている範囲と、GitHub API の仕様制限により手動設定が必要な範囲**:

  | カンバン初期設定項目 | 自動化可否 | 理由・対応方法 |
  | :--- | :---: | :--- |
  | カンバン（Projects v2）の作成・リポジトリ連携 | **自動** | GraphQL（`createProjectV2` / `linkProjectV2ToRepository`）で実行 |
  | 8 ステータス・`Impact`・`Severity` フィールドと色の設定 | **自動** | GraphQL（`createProjectV2Field` / `updateProjectV2Field`）で実行 |
  | `Kanban`（Board レイアウト）ビューの作成 | **自動** | REST API（`POST .../projectsV2/{number}/views`）で実行 |
  | ビルトイン Workflows の ON / OFF 状態の監査・警告 | **自動（監査のみ）** | GraphQL（`ProjectV2.workflows`）で読み取り、`--check-workflows` で過不足を検査（未設定・競合があれば終了コード `1`） |
  | ビルトイン Workflows の **ON / OFF 切り替え** | **手動（Web UI）** | GitHub GraphQL / REST API に `ProjectV2Workflow` を有効化・無効化する Mutation / エンドポイントが存在しないため |
  | ビルトイン Workflows の **フィルタ条件・セット値**（`is:issue is:open` / `Status: Backlog`） | **手動（Web UI）** | `ProjectV2Workflow` 型に条件・設定値フィールドが公開されておらず、API からの書き込みも読み取りも不可のため |
  | 既定 `View 1`（Table）の変更・削除、カード表示項目（`Labels` / `Impact` / `Severity`）の ON | **手動（Web UI）** | Projects v2 Views API がビュー作成（`name` / `layout`）のみ対応しており、カード表示フィールド設定 API が未提供のため |

- カンバンを Web（`https://github.com/orgs/<product-org>/projects/<N>`）で開き、上記の手動項目を初期設定します。
  1. 右上の **`...` メニュー > Workflows** を開き、新規作成した Issue が自動でカンバンの `Backlog` に入るよう次の2つのビルトイン Workflow を有効化する（**必須**）
     - **Auto-add to project**: 対象リポジトリを選び、フィルタ `is:issue is:open` で **Save and turn on workflow**
     - **Item added to project**: **Set value** で `Status: Backlog` を選び **Save and turn on workflow**

     同じ画面で、ステータス変更や自動クローズを行う他のビルトイン Workflow は **OFF にしてください（必須）**。ON のままだと、AI ループがラベル同期で設定した `Release`（Issue Close 時）や `Wait`（エラー時）のステータスが上書きされたり、スモークテスト前に Issue が閉じられたりします。設定後に `bash .github/scripts/setup-board.sh --check-workflows <product-org>/<product-repo>` を実行すると ON / OFF の設定漏れがないか確認できます。

     | ビルトイン Workflow | 設定 | 理由 |
     | :--- | :---: | :--- |
     | `Auto-add to project` | **ON** | 新規 Issue（`is:issue is:open`）をカンバンに自動追加する |
     | `Item added to project`（Status: Backlog） | **ON** | 追加された Issue を `Backlog` に置く |
     | `Auto-add sub-issues to project` | **任意（ON 可）** | 子 Issue（Sub-issues）をカンバンへ自動追加する（ステータスを上書きしないため競合しない） |
     | `Item closed` | **OFF** | 既定で ON。Close 時に `Done` へ移し、`Release` を上書きする |
     | `Pull request merged` | **OFF** | 既定で ON。マージ時に `Done` へ移し、`Release` を上書きする |
     | `Pull request linked to issue` | **OFF** | PR リンク時にステータスを書き換え、`Wait` やラベル同期結果を上書きする |
     | `Auto-close issue` | **OFF** | カンバンのステータス変更時に Issue を自動で Close し、スモークテスト通過前の `Release` 待機を壊す |
     | `Code review approved` | **OFF** | レビュー承認時にステータスを変え、`Wait` などを上書きする |
     | `Code changes requested` | **OFF** | 変更要求時にステータスを変え、`Wait` などを上書きする |
     | `Item reopened` | **OFF** | Issue 再オープン時にステータスを書き換え、ラベル状態を上書きする |
  2. `Kanban`（Board）ビューを開く（自動作成できなかった場合は **Board**（Column: `Status`）のビューを追加する）
  3. **Fields** で **`Labels`・`Impact`・`Severity`** を ON にして **Save**

#### 作成されるラベル19個

`setup-labels.sh` が作成するラベルの一覧です。名前・色・説明（description）は `core/entities/constants/LabelsConst.ts` の `LABEL_COLORS` / `LABEL_DESCRIPTIONS` と一致しており、実行中にラベルが無い場合も同じ色・説明で自動作成されます（付与者: 👤 人間 / 🤖 AI）。

##### AI 実行対象

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `AI` | `#7057ff` | 👤🤖 | 👤 仕様確認後に付与。🤖 子 Issue 起票時（`project-decomposer.yml`）・PR 作成時（`implementer.yml`）・改善 Issue 起票時（`deploy-and-loop.yml`） | AI に任せる Issueに付ける（`.github/ai-loop.config.json` の `aiLabel` で変更可） |

##### ステータス（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `status:project` | `#fb8500` | 👤 | 親 Issue 作成時に人が付与（`AI` と併用で `project-decomposer.yml` が起動） | カンバン `Project`（Orange）。`AI` と一緒に付けると複数の子 Issueに自動分割 |
| `status:backlog` | `#cfd3d7` | 👤🤖 | Issue 作成時。🤖 子 Issue・改善 Issue の起票時、仕様追記時（`spec-writer.yml`）、カンバン同期（`kanban-sync.yml`） | カンバン `Backlog`（Gray） |
| `status:ready` | `#0969da` | 👤 | 仕様確認後に `AI` と一緒に付与。`Wait` からの再開時も付け直す（`implementer.yml` が起動） | カンバン `Ready`（Blue）。`AI` と一緒に付けると実装開始 |
| `status:inprogress` | `#1a7f37` | 🤖 | 実装開始時（`implementer.yml`）、Request changes 後の修正時（`revise-pr.yml`） | カンバン `InProgress`（Green）。実装中・修正中 |
| `status:inreview` | `#fbca04` | 🤖 | PR 作成・更新時（`implementer.yml` / `revise-pr.yml`） | カンバン `InReview`（Yellow）。PR レビュー待ち |
| `status:release` | `#8250df` | 🤖👤 | PR の Approve → Squash Merge 時（`approve-release.yml`）、子・単体 Issue の Close 時 | カンバン `Release`（Purple）。子 Issue・単体 Issueの完了状態 |
| `status:wait` | `#cf222e` | 🤖👤 | 仕様の判断が必要・リスク表不許可・品質ゲート失敗・差分チェック不合格・スモークテスト失敗時（各ワークフロー）。人が手動で付けても可 | カンバン `Wait`（Red）。人間の判断待ち |
| `status:done` | `#f778ba` | 🤖👤 | 子 Issue がすべて `Release` になった時（`deploy-and-loop.yml` / `kanban-sync.yml`）、親 Issue の Close 時 | カンバン `Done`（Pink）。`Project`（親 Issue）の完了状態 |

##### 影響度 / Impact（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `impact:low` | `#c2e0c6` | 🤖👤 | 仕様追記時に AI が初期評価（`spec-writer.yml` / `project-decomposer.yml`）。人が見直して変更可 | システムへの影響度：低 |
| `impact:medium` | `#fef2c0` | 🤖👤 | 同上 | システムへの影響度：中 |
| `impact:high` | `#f9d0c4` | 🤖👤 | 同上 | システムへの影響度：高 |

##### 深刻度 / Severity（1つだけ）

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `severity:low` | `#bfdadc` | 🤖👤 | 仕様追記時に AI が初期評価（`spec-writer.yml` / `project-decomposer.yml`）。人が見直して変更可 | 機能・ビジネス上の深刻度：低 |
| `severity:medium` | `#f9c513` | 🤖👤 | 同上 | 機能・ビジネス上の深刻度：中 |
| `severity:high` | `#d93f0b` | 🤖👤 | 同上 | 機能・ビジネス上の深刻度：高 |

##### PR ゲート・自律ループ制御

| ラベル | 色 | 付与者 | 主な付与タイミング・ワークフロー | 用途 |
| :--- | :---: | :---: | :--- | :--- |
| `auto-release:eligible` | `#0e8a16` | 🤖 | 差分チェック合格時に PR へ付与（`review-gate.yml`） | 差分チェック合格。人間が Approve すると自動マージされる |
| `auto-release:blocked` | `#d93f0b` | 🤖 | 差分チェック不合格時に PR へ付与（`review-gate.yml`） | 差分チェック不合格・エスカレーション。自動マージしない |
| `ai-discovered` | `#0052cc` | 🤖 | リリース後に AI が改善 Issue を起票する時（`deploy-and-loop.yml`） | リリース後の自律ループで AI が起票した改善 Issue |
| `human-decision-required` | `#b60205` | 🤖 | 親 Issue の分割に人の判断が必要な時（`project-decomposer.yml`） | 人間のレビュー・判断が必要な状態（`status:wait` と併用） |

### Step 4. GitHub App（Bot）の準備

AI が操作するときの Bot アカウントを、**プロダクト側の Organization** に用意します。

> [!WARNING]
> **個人アカウント側の作成画面（`https://github.com/settings/apps/new`）と間違えないよう注意してください。**
> 個人側に作ると Organization のカンバン権限（`Projects`）を付与できません。必ず **`https://github.com/organizations/<product-org>/settings/apps/new`**（Organization 側）で作成してください。

> [!TIP]
> **同じ Org 内の2つ目以降のリポジトリに導入する場合**
> 新しく App を作り直す必要はありません。`https://github.com/organizations/<product-org>/settings/installations` から既存 App の **Configure > Repository access** を開き、対象リポジトリを追加して **Save** するだけで、同じ `GH_APP_ID` と `.pem` 秘密鍵をそのまま使い回せます。

新規に作成する手順:

1. **`https://github.com/organizations/<product-org>/settings/apps/new`** を開きます。
2. 次のように設定して作成します。
   - **GitHub App name**: 一意な任意の名前（例: `<product>-ai-loop`。PRなどには `<product>-ai-loop[bot]` と表示されます）
   - **Homepage URL**: `https://github.com/<product-org>/<product-repo>`
   - **Webhook**: **`Active` のチェックを外す**（イベントは GitHub Actions で受け取るため不要）
   - **Repository permissions**:
     - `Contents`: Read and write（ブランチへの push、リベース、マージ）
     - `Issues`: Read and write（仕様の追記、チェックリスト更新、コメント、ラベル、Sub-issues 紐づけ）
     - `Pull requests`: Read and write（PR作成、レビューの取得、レビュアー指定、マージ）
     - `Metadata`: Read-only（自動で選ばれます）
   - **Organization permissions**:
     - `Projects`: Read and write（カンバンの更新）
   - **Where can this GitHub App be installed?**: `Only on this account`
3. 作成後に次の3つを行います。
   - 画面上部の **App ID**（数字）を控える
   - **Private keys > Generate a private key** で `.pem` ファイルをダウンロードして保管する
   - 左メニュー **Install App** から Org にインストールする（全リポジトリ、または対象リポジトリを選択）

### Step 5. Anthropic の認証設定（API キーなし）

API キーを発行せず、GitHub Actions の OIDC トークンで Claude Code を使えるようにします。

1. **Subject Pattern 用の文字列を生成する**
   以下のコマンドを実行すると、Org とリポジトリの数値 ID を取得して Subject Pattern をそのまま出力します。

   ```bash
   ORG="<product-org>"
   REPO="<product-repo>"
   ORG_ID=$(gh api "orgs/${ORG}" --jq '.id')
   REPO_ID=$(gh api "repos/${ORG}/${REPO}" --jq '.id')
   echo "repo:${ORG}@${ORG_ID}/${REPO}@${REPO_ID}:*"
   ```

   > [!IMPORTANT]
   > リポジトリを別の Org に移管すると `<product-org>@<org_id>` の部分が変わります。移管したときは、Anthropic 側の **Subject Pattern** と **Claim Conditions** の両方を更新してください。

2. **Anthropic Console で Federation Rule を作る**
   - Anthropic Console（`https://platform.claude.com/keys/workload-identity`）で Workspace と Service Account を用意し、Workload Identity Federation Rule を作ります。
     - **Issuer URL**: `https://token.actions.githubusercontent.com`
     - **Audience**: `https://api.anthropic.com`
     - **Subject Pattern**: 上で出力された `repo:<product-org>@<org_id>/<product-repo>@<repo_id>:*`
     - **Claim Conditions**（任意）: `repository = "<product-org>/<product-repo>"` / `repository_owner = "<product-org>"`
   - 次の4つの ID を控えます。
     - `ANTHROPIC_FEDERATION_RULE_ID`（`fdrl_...`）
     - `ANTHROPIC_ORGANIZATION_ID`（UUID）
     - `ANTHROPIC_SERVICE_ACCOUNT_ID`（`svac_...`）
     - `ANTHROPIC_WORKSPACE_ID`（`wrkspc_...`）

   > [!TIP]
   > **2つ目以降のリポジトリ（別 Org でも可）に導入する場合**
   > 既存の Organization / Workspace（`wrkspc_...`）/ Service Account（`svac_...`）をそのまま共通利用できます。同じ Service Account の下に新しいリポジトリ用の **Federation Rule（`fdrl_...`）を1つ追加するだけ** で設定完了です。

### Step 6. Variables と Secrets の登録

プロダクトのリポジトリの **Settings > Secrets and variables > Actions**（`https://github.com/<product-org>/<product-repo>/settings/secrets/actions`）で登録します。

> [!WARNING]
> GitHub Free プランの Org では Organization secrets の共有制限があるため、Private / Public を問わずリポジトリ単位の **Repository secrets / variables** に登録するのが確実です。

#### Variables（`Variables` タブ）

| 名前 | 必須 | 内容 |
| :--- | :---: | :--- |
| `GH_APP_ID` | ✅ | Step 4 の App ID（数字） |
| `ANTHROPIC_FEDERATION_RULE_ID` | ✅ | Step 5 の Federation Rule ID（`fdrl_...`） |
| `ANTHROPIC_ORGANIZATION_ID` | ✅ | Step 5 の Organization ID（UUID） |
| `ANTHROPIC_SERVICE_ACCOUNT_ID` | ✅ | Step 5 の Service Account ID（`svac_...`） |
| `ANTHROPIC_WORKSPACE_ID` | ✅ | Step 5 の Workspace ID（`wrkspc_...`） |

#### Secrets（`Secrets` タブ）

| 名前 | 必須 | 内容 |
| :--- | :---: | :--- |
| `GH_APP_PRIVATE_KEY` | ✅ | Step 4 でダウンロードした `.pem` ファイルの中身すべて（`-----BEGIN ...` から末尾まで） |
| `DEPLOY_SSH_HOST` / `USER` / `KEY` / `COMMAND` | 任意 | リリース時に SSH でデプロイもしたい場合 |
| `PROJECT_PAT` | 任意 | GitHub App の代わりに PAT（`repo` + `project`）を使う場合 |
| `ANTHROPIC_API_KEY` | 任意 | OIDC の代わりに API キーを使う場合（ワークフローの書き換えは不要です） |

<details>
<summary>💻 <code>gh</code> CLI でまとめて登録・確認するコマンド例（クリックで展開）</summary>

※ `<...>` の部分は必ず実際の値に置き換えてから1行ずつ実行してください。実行後に `gh variable list` でプレースホルダー文字列のまま残っていないか確認できます。

```bash
TARGET_REPO="<product-org>/<product-repo>"

gh variable set GH_APP_ID                    --repo "$TARGET_REPO" --body "<App ID(数字)>"
gh variable set ANTHROPIC_FEDERATION_RULE_ID --repo "$TARGET_REPO" --body "<fdrl_...>"
gh variable set ANTHROPIC_ORGANIZATION_ID    --repo "$TARGET_REPO" --body "<Organization UUID>"
gh variable set ANTHROPIC_SERVICE_ACCOUNT_ID --repo "$TARGET_REPO" --body "<svac_...>"
gh variable set ANTHROPIC_WORKSPACE_ID       --repo "$TARGET_REPO" --body "<wrkspc_...>"

gh secret set GH_APP_PRIVATE_KEY --repo "$TARGET_REPO" < /path/to/your-app.private-key.pem

# 登録値の確認（値と登録状況が一覧表示されます）
gh variable list --repo "$TARGET_REPO"
gh secret list   --repo "$TARGET_REPO"
```

</details>

### Step 7. マージして動作確認

ワークフローは **デフォルトブランチにマージされてから** 動き始めます。

1. Step 1〜2 のファイルを PRでデフォルトブランチにマージします。
2. 続けて、次の順で自律ループ全体の動作を確認します。

| # | やること | 確認すること |
| :---: | :--- | :--- |
| 1 | 小さなタスク（例:「〇〇関数の境界値テストを追加」）を**本文を空のまま** Issue 作成し（新規作成時点で Projects v2 の `Backlog` に入る）、続けて **`AI` ラベル**を付ける | 本文に仕様が追記され、`status:backlog` と Impact / Severity ラベルが付く |
| 2 | 仕様を確認して `status:ready` を付ける（`AI` は付いたまま） | `Ready` → `InProgress` → `InReview` と進み、Bot が PRを作ってあなたをレビュアーに指定する。Issueの受け入れ条件にチェックが入り、先頭に PRリンクが付く。差分チェック結果が Issueに記録され、PRに `auto-release:eligible` が付く |
| 3 | （任意）PRに Request changes で軽い修正を依頼 | 一度 `InProgress` に戻り、修正が push されて再レビュー依頼が来る |
| 4 | PRを Approve | Bot が Squash Merge し、`Release` に移る。スモークテスト通過で対象 Issueが完了クローズされ、次の Issue起票が実行される |
| 5 | （任意）`status:project` + `AI` で親 Issueを試す | ガードレール適合粒度の複数の子 Issue（Sub-issues）が自動作成され、すべての子 Issueが `Release` になると親 Issueが自動で `Done` に移り完了クローズされる |

<details>
<summary>💡 補足: Organization を使わず、個人アカウントで使う場合</summary>

個人アカウントのカンバン（`users/<username>/projects/<N>`）には GitHub App の権限を付けられません。その場合は、**自動化専用の GitHub アカウント**を用意して PAT で動かします。

1. 自動化専用の GitHub アカウントを作り、対象リポジトリの **Collaborators** とカンバンの **Manage access（Write）** に招待する
2. そのアカウントで `repo` と `project` 権限の Personal Access Token（Classic）を発行する
3. `GH_APP_ID` / `GH_APP_PRIVATE_KEY` の代わりに、Secret **`PROJECT_PAT`** にトークンを登録する（ワークフローの書き換えは不要です）

</details>

---

## 7. 設定リファレンス

`.github/ai-loop.config.json` の設定一覧です（`<...>` は自分の値に置き換えてください。各キーはすべて省略可能で、省略時はコメントに記載のデフォルト値が使われます）。

> [!NOTE]
> 実際の `.github/ai-loop.config.json` は標準 JSON のため、コメント（`// ...`）は書けません。そのまま使えるコメントなしのひな形は [`templates/caller-repo/.github/ai-loop.config.json`](./templates/caller-repo/.github/ai-loop.config.json) にあります。

```jsonc
{
  // string (default: "AI") — AI に任せる Issue に付けるラベル名
  "aiLabel": "AI",

  // string (default: "ja") — 統合キー。Claude の自然文出力言語（{{OUTPUT_LANGUAGE}}）とエンジン定型文・内蔵テンプレートの表示ロケールを 1 キーで決める
  // 9 ロケール（ja / en / zh-CN / zh-TW / es / fr / de / ko / pt）と別名を受け付け、{{OUTPUT_LANGUAGE}} には自然言語名（例: "ja" → "Japanese"）が渡る
  // 自由記述の言語名（例: "Italian"）はそのまま {{OUTPUT_LANGUAGE}} に渡り、表示ロケールは en になる
  "language": "ja",

  // 非推奨の互換キー "locale"（例: "locale": "ja"）は引き続き受け付け、有効な値なら language から導出した表示ロケールより優先する

  // object (任意) — OIDC 設定（通常は GitHub Actions Variables で渡す）および役割別の Claude モデル・推論強度の任意オーバーライド
  // models 未指定または空文字の役割キーは既定値（specWriter / projectDecomposer / implementer / prReviser / conflictResolver / reviewJudge = "sonnet"、acceptanceChecker / revisionSummarizer / issueDiscoverer = "haiku"）にフォールバックし、efforts は指定された役割のみ --effort を付与する
  // "anthropic": {
  //   "oidc": {
  //     "federationRuleId": "",
  //     "organizationId": "",
  //     "serviceAccountId": "",
  //     "workspaceId": "",
  //     "audience": "https://api.anthropic.com"
  //   },
  //   "models": {
  //     "specWriter": "sonnet",
  //     "projectDecomposer": "sonnet",
  //     "implementer": "sonnet",
  //     "prReviser": "sonnet",
  //     "conflictResolver": "sonnet",
  //     "reviewJudge": "sonnet",
  //     "acceptanceChecker": "haiku",
  //     "revisionSummarizer": "haiku",
  //     "issueDiscoverer": "haiku"
  //   },
  //   "efforts": {
  //     "implementer": "high"
  //   }
  // },

  "board": {
    // string (default: "") — カンバンを持つ Org 名（またはユーザー名）。空文字ならリポジトリのオーナー
    "owner": "<product-org>",
    // number | null (default: null) — カンバン番号（URL の .../projects/<N>）。null ならリンク済みカンバンを自動検出
    "projectNumber": 1,
    // object — カンバンのフィールド名（setup-board.sh で作成した名前と合わせる）
    "fields": {
      "status": "Status",
      "impact": "Impact",
      "severity": "Severity"
    },
    // object — カンバンのステータス選択肢名（setup-board.sh で作成した名前と合わせる）
    "statuses": {
      "project": "Project",
      "backlog": "Backlog",
      "ready": "Ready",
      "inprogress": "InProgress",
      "inreview": "InReview",
      "release": "Release",
      "wait": "Wait",
      "done": "Done"
    }
  },

  // string (default: "24") — lint / test などを実行する Node.js のバージョン
  "nodeVersion": "24",

  // string (default: "pnpm@10.11.0") — 使うパッケージマネージャ（例: "pnpm@10.11.0", "yarn@4.5.0", "npm"）
  // "npm" / "npm@..." 指定時は Corepack をスキップして Node.js 同梱の npm を使用（commands.install: "npm ci" 推奨）
  "packageManager": "pnpm@10.11.0",

  // object (各キー string) — 実装・チェック時に上から順で実行。空文字 "" にするとそのステップをスキップ
  "commands": {
    "install": "pnpm install --frozen-lockfile", // default: "pnpm install --frozen-lockfile"
    "lint": "pnpm lint",                         // default: "pnpm lint"
    "typecheck": "pnpm typecheck",               // default: "pnpm typecheck"
    "build": "pnpm build",                       // default: "pnpm build"
    "test": "pnpm test",                         // default: "pnpm test"
    "smokeTest": "bash .github/scripts/smoke-test.sh" // default: ""（リリース後に実行。空文字ならスキップ）
  },

  "guardrails": {
    // object — リスク表。Impact（行）× Severity（列）ごとに true: AI 実行可 / false: Wait へ（一部だけの指定も可）
    "riskMatrix": {
      "Low": { "Low": true, "Medium": true, "High": false },
      "Medium": { "Low": true, "Medium": false, "High": false },
      "High": { "Low": false, "Medium": false, "High": false }
    },
    // チェック①（実装開始前のリスク表チェック）
    "gate1": {
      "enabled": true,            // boolean (default: true) — チェック①を使うか
      "requireRiskLabels": true,  // boolean (default: true) — Impact / Severity ラベル未付与の Issue を Wait に移すか
      "maxChangedLines": 400      // number | null (default: gate2 の値) — 仕様作成・Project 分割時の見積もり行数上限（null / 0 で無制限。常に gate2 以下に切り詰め）
    },
    // チェック②（PR 作成後の実差分チェック）
    "gate2": {
      "enabled": true,            // boolean (default: true) — チェック②を使うか
      "checkRiskMatrix": true,    // boolean (default: true) — 差分から AI が再評価した Impact × Severity でもリスク表を判定するか
      "checkSpecAlignment": true, // boolean (default: true) — Issue の仕様から逸脱していないかを確認するか
      "maxChangedLines": 500      // number | null (default: 400) — 実差分の変更行数（追加 + 削除）上限（null / 0 で無制限。未指定時は旧キー guardrails.maxChangedLines にフォールバック）
    },
    // number | null (default: 12) — 1 PR で変更できるファイル数上限（null / 0 で無制限。数値文字列可。不正値（負数・小数・数字以外）はデフォルトにフォールバック）
    "maxChangedFiles": 12,
    // number | null (default: 400) — 互換用の旧キー（gate2 / gate1 の maxChangedLines 未指定時のフォールバック。不正値は未指定扱い）
    // "maxChangedLines": 400,
    // number (default: 3) — Request changes による自動手直しの上限回数（1 以上の整数。超えたら Wait へ）
    "maxReviewIterations": 3,
    // boolean (default: true) — Approve 時に競合があれば自動でリベース・競合解消するか（false または解消不可なら Wait へ）
    "autoRebaseOnConflict": true,
    // string[] (default: [".github/**", "**/Dockerfile", "package.json", "pnpm-lock.yaml", "package-lock.json"])
    // AI に変更させないルート相対パスパターン（1つでも変更されたら Wait へ）
    "protectedGlobs": [
      ".github/**",
      "**/Dockerfile",
      "migrations/**",
      "src/auth/**",
      "package.json",
      "pnpm-lock.yaml",
      "package-lock.json"
    ],
    // boolean (default: true) — 既存テストの削除（テストファイル削除・it() / test() 数の減少）を禁止するか
    "forbidTestDeletion": true
  },

  // string[] (default: []) — PR 作成時にレビュアーに指定する GitHub ユーザー名
  "reviewers": ["<your-github-username>"],

  "loop": {
    "enabled": true,              // boolean (default: true) — リリース後に次の改善案を探して Issue を起票するか
    "maxOpenAiBacklogIssues": 2,  // number (default: 2) — AI が起票した未着手 Issue の上限数（作りすぎ防止）
    "focusAreas": ["src"]         // string[] (default: []) — 改善案を優先探索するディレクトリ（空なら保護パスを除く全体）
  },

  "branches": {
    "projectBase": "ai/project-{{ISSUE_NUMBER}}", // string (default: "ai/project-{{ISSUE_NUMBER}}") — 親 Project の統合ブランチ名
    "issue": "ai/issue-{{ISSUE_NUMBER}}",         // string (default: "ai/issue-{{ISSUE_NUMBER}}") — 単体 Issue の作業ブランチ名
    "childIssue": "ai/issue-{{ISSUE_NUMBER}}"     // string (default: branches.issue と同じ) — 子 Issue の作業ブランチ名
  },

  "pullRequest": {
    "issue": {
      // string (default: "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})") — Issue の実装 PR のタイトル
      "titleTemplate": "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
      // string (default: "") — Issue の実装 PR 本文のカスタムテンプレート（ルート相対パス。"" なら内蔵テンプレート）
      "bodyTemplatePath": ""
    },
    "projectIntegration": {
      // string (default: "Project #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ") — 統合 PR のタイトル
      "titleTemplate": "Project #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ",
      // string (default: "") — 統合 PR 本文のカスタムテンプレート（ルート相対パス。"" なら内蔵テンプレート）
      "bodyTemplatePath": ""
    }
  }
}
```

### ブランチ命名と PR テンプレート

#### 使えるプレースホルダー

| プレースホルダー | 内容 | 使える場所 |
| :--- | :--- | :--- |
| `{{ISSUE_NUMBER}}` | Issue 番号（統合ブランチ・統合 PR では親 Project の番号） | `branches.*`（**必須・ちょうど1回**）、すべての PR タイトル・本文 |
| `{{ISSUE_TITLE}}` | Issue のタイトル（統合 PR では親 Project のタイトル） | すべての PR タイトル・本文 |
| `{{HEAD_BRANCH}}` | PR の作業ブランチ名（統合 PR では統合ブランチ名） | PR タイトル、統合 PR 本文 |
| `{{BASE_BRANCH}}` | PR のマージ先ブランチ名 | PR タイトル、統合 PR 本文 |
| `{{PROJECT_OVERVIEW}}` | 親 Project の概要（`## 1. 概要・目的` / `## 概要` セクション。1500 文字で切り詰め） | 統合 PR 本文 |
| `{{SUB_ISSUE_LIST}}` | 統合ブランチに取り込まれた子 Issue の一覧（`- #<番号> <タイトル>`、番号順） | 統合 PR 本文 |
| `{{BASE_BRANCH_NOTE}}` | 子 Issue の PR が統合ブランチ向けのときの補足（親 Project 番号つき）。それ以外は空 | Issue の実装 PR 本文 |

`branches.*`（`branches.projectBase` / `branches.issue` / `branches.childIssue`）は `{{ISSUE_NUMBER}}` をちょうど1回含み、展開後に有効な Git ブランチ名になる必要があります。条件を満たさない値は既定値に戻ります（`childIssue` は `branches.issue` の値に戻ります）。また PR のタイトルと本文は `pullRequest.issue.titleTemplate` / `pullRequest.issue.bodyTemplatePath` および `pullRequest.projectIntegration.titleTemplate` / `pullRequest.projectIntegration.bodyTemplatePath` でカスタマイズできます。

#### 設定例: `feature/` 系のブランチ名にする

```json
{
  "branches": {
    "projectBase": "feature/base-issue-{{ISSUE_NUMBER}}",
    "issue": "feature/issue-{{ISSUE_NUMBER}}"
  },
  "pullRequest": {
    "issue": {
      "titleTemplate": "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
      "bodyTemplatePath": ".github/ai-loop/pr-body.md"
    },
    "projectIntegration": {
      "titleTemplate": "Project #{{ISSUE_NUMBER}}: {{ISSUE_TITLE}}",
      "bodyTemplatePath": ".github/ai-loop/project-pr-body.md"
    }
  }
}
```

この例では、親 Project #10 の統合ブランチは `feature/base-issue-10`、子 Issue #11 の作業ブランチは `feature/issue-11` になります（`childIssue` を省略すると `issue` と同じパターンになります）。

#### カスタム本文テンプレートの配置とフォールバック

- `bodyTemplatePath` には導入先リポジトリのルートからの相対パスを書きます（例: `.github/ai-loop/pr-body.md`）。中身はプレースホルダーを含む Markdown です。
- 絶対パス、`..` を含むパス、リポジトリ外を指すシンボリックリンク、存在しないファイル、読み込みに失敗したファイルの場合は、警告を出したうえで内蔵テンプレート（`templates/github/pull-request/body.md` / `project-body.md`）を使います。エラーで止まることはありません。
- 本文に関連 Issue の参照がない場合は、先頭に自動で追加されます（Issue の実装 PR は `Refs #<番号>`、統合 PR は `Closes #<親Project番号>`）。そのため、カスタムテンプレートでもチェック②や親 Project のクローズが正しく動きます。

#### 統合 PR の本文構成とレビュアー

内蔵の統合 PR 本文（`templates/github/pull-request/project-body.md`）は次の構成です。

1. **概要**: `Closes #<親Project番号>`、統合ブランチ → ベースブランチの説明、親 Project の概要（`{{PROJECT_OVERVIEW}}`）
2. **変更内容**: 統合ブランチに取り込まれた子 Issue の一覧（`{{SUB_ISSUE_LIST}}`）
3. **レビュー**: AI Review Gate と自動マージの対象外であること、人間が Approve して手動でマージすること

統合 PR を作ると、`reviewers` に書いたユーザーがレビュアーに自動で指定されます（指定に失敗しても PR 作成は続行します）。

#### `review-gate.yml` の起動条件

スターターの `review-gate.yml` の起動条件は、`contains(github.event.pull_request.labels.*.name, 'AI') || startsWith(github.head_ref, 'ai/issue-')` です。AI の実装 PR には作成時に `AI` ラベルが付くため、`branches.*` でブランチ名を変えても AI Review Gate が動きます。統合 PR には `AI` ラベルが付かないため、これまでどおり対象外です。`aiLabel` を変更している場合は、条件中の `'AI'` も同じラベル名に書き換えてください。以前のスターター（`startsWith(github.head_ref, 'ai/issue-')` だけ）を使っている場合は、`if` 条件をこの内容に書き換えてください。

### 多言語化（i18n: `language` と `locale`）

ユーザーとの接点（Issue / PR 本文テンプレート、エンジンが投稿する進行・保留・監査コメント、および Claude の応答言語）は、`.github/ai-loop.config.json` の統合キー `language` だけで制御できます（スターター設定は `"language": "ja"` の 1 キーです）。

- **統合キー `language`（既定値 `"ja"`）**: Claude の出力言語（`{{OUTPUT_LANGUAGE}}`）と、エンジン定型文・内蔵テンプレートの表示ロケールの両方を決めます。`language`・`locale` の両方を省略した場合は `language: "Japanese"`（`{{OUTPUT_LANGUAGE}}`）、表示ロケール `ja` になります。
- **対応ロケール（9 ロケール）と主な別名**: 大文字小文字・前後の空白・`_` / `-` の違いは無視されます。

  | 正規値 | `{{OUTPUT_LANGUAGE}}` | 主な別名 |
  | :--- | :--- | :--- |
  | `ja` | `Japanese` | `ja-JP`, `Japanese`, `日本語` |
  | `en` | `English` | `en-US`, `en-GB`, `English` |
  | `zh-CN` | `Simplified Chinese` | `zh`, `zh-Hans`, `Chinese`, `Simplified Chinese`, `简体中文`, `中文` |
  | `zh-TW` | `Traditional Chinese` | `zh-Hant`, `zh-HK`, `zh-MO`, `Traditional Chinese`, `繁體中文` |
  | `es` | `Spanish` | `es-ES`, `es-MX`, `Spanish`, `Español` |
  | `fr` | `French` | `fr-FR`, `fr-CA`, `French`, `Français` |
  | `de` | `German` | `de-DE`, `German`, `Deutsch` |
  | `ko` | `Korean` | `ko-KR`, `Korean`, `한국어` |
  | `pt` | `Portuguese` | `pt-BR`, `pt-PT`, `Portuguese`, `Português` |

- **自由記述の言語名**: 上記のいずれにも解決できない言語名（例: `"language": "Italian"`）は原文のまま `{{OUTPUT_LANGUAGE}}` に渡り、Claude はその言語で応答します。表示ロケール（定型文・内蔵テンプレート）は `en` になります。
- **非推奨の互換キー `locale`**: 旧設定の `"locale": "ja"` のような指定は引き続き受け付けます。有効な値（上記の正規値・別名）であれば `language` から導出した表示ロケールより優先され、不正な値は無視されます。新規の設定では `locale` を書かず `language` だけを指定してください。
- **統合 PR タイトル**: 表示ロケールが `ja` 以外で `pullRequest.projectIntegration.titleTemplate` が未指定の場合は、英語の既定統合 PR タイトルが使われます。
- **Claude の応答言語**: 全 9 種のプロンプト（仕様作成・Project 分割・実装・検収・関門②監査・手直し・手直し要約・競合解消・次タスク探索）に `{{OUTPUT_LANGUAGE}}` として正規化後の `language` の値が渡され、Claude の自然文応答はその言語に従います（JSON キー名や既存コードの識別子・コメント言語は変更しません）。
- **ロケール別テンプレートの配置**: 内蔵のロケール別 Markdown テンプレートは `templates/locales/<locale>/**`（英語版は `templates/locales/en/github/**` および `templates/github/en/**`）に配置されています。英語で運用する導入先リポジトリ向けの手動仕様書 Issue テンプレートも `templates/caller-repo/.github/ISSUE_TEMPLATE/task-spec.en.md`（および `templates/locales/en/caller-repo/.github/ISSUE_TEMPLATE/task-spec.md`）に用意しているため、必要に応じて導入先の `.github/ISSUE_TEMPLATE/` に配置して利用できます。
- **本文テンプレートの解決優先順位（代替順: 指定ロケール → en → ja）**:
  1. `pullRequest.*.bodyTemplatePath` で指定された導入先リポジトリ内のカスタムテンプレート（ロケールに関係なく最優先）
  2. 指定ロケールの内蔵テンプレート（`templates/locales/<locale>/**` / `templates/github/<locale>/**`）
  3. 指定ロケールのテンプレートがない場合は英語（`en`）の内蔵テンプレート（`templates/locales/en/**` / `templates/github/en/**`）
  4. 既定の日本語（`ja`）内蔵テンプレート（`templates/github/**`）

---

## 8. このリポジトリの開発（ドッグフーディング）

このリポジトリ（`mamepon-developers/ai-loop-workflows`）自身も、自分自身のワークフローとカンバンで自律運用しています（設定例として [`.github/ai-loop.config.json`](./.github/ai-loop.config.json) と [`CLAUDE.md`](./CLAUDE.md) をそのまま参照できます）。

```bash
pnpm install --frozen-lockfile                      # 依存パッケージのインストール
pnpm lint:check                                     # Lint・フォーマット検査 (biome check .)
pnpm typecheck                                      # 型チェック (tsc --noEmit)
pnpm test                                           # 単体テスト (node --import tsx --test)
bash .github/scripts/smoke-test.sh                  # スモークテスト一括実行
bash .github/scripts/setup-board.sh --check-workflows # カンバンのビルトイン Workflows 設定監査
```

Push / Pull Request 時には 3 つの CI ワークフロー（[`.github/workflows/lint.yml`](./.github/workflows/lint.yml)、[`.github/workflows/typecheck.yml`](./.github/workflows/typecheck.yml)、[`.github/workflows/test.yml`](./.github/workflows/test.yml)）が Lint・型チェック・単体テストをそれぞれ並列で自動実行します。

---

## 9. ライセンス

[Apache License 2.0](./LICENSE)
