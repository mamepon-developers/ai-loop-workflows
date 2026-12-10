# CLAUDE.md — `Toheros` (`mamepon-developers/toheros`) Engineering Guidelines

このドキュメントは、Claude Code が本リポジトリ（`toheros` 自身）で自律調査・Project タスク分割・自動実装・差分監査を行う際のプロジェクト規約を定義します。

## 1. 必須品質ゲートコマンド
本リポジトリは Node.js 24 + `tsx`（`--import tsx`）および InversifyJS（`inversify` + `reflect-metadata`）を採用しており、ビルド成果物生成ステップはありません。コード変更後は必ずルートディレクトリで以下の品質ゲートを実行し、すべてエラーゼロで通過させてください。

```bash
pnpm lint        # Biome による自動整形・自動修正 (biome check --write . && biome format --write .)
pnpm lint:check  # Biome による Lint / フォーマット検査 (biome check .)
pnpm typecheck   # 型チェック (tsc --noEmit)
pnpm test        # 単体テスト実行 (node --import tsx --test tests/*.test.ts)
```

Lint / フォーマット（Biome: `pnpm lint:check`）は `.github/workflows/lint.yml` の CI ワークフローでも検査されます。PR 作成前のフォーマット落ちを防ぐため、コード変更後は必ず `pnpm lint` で自動整形したうえで `pnpm lint:check` がエラーゼロで通ることを確認してください（AI 自動実装の品質ゲートでも `.github/toheros.config.json` の `commands.lint` に `pnpm lint:check` を設定して実行します）。

## 2. ディレクトリ構成とアーキテクチャ規約（7レイヤー + VO/DTO + InversifyJS DI）
- **`core/`（ルート直下の独立基盤 — どこからでも参照可能、`src/` への依存は完全禁止）**:
  - `core/entities/vo/`: 不変の基底値オブジェクト `ValueObject<T>` とドメイン VO 群（`IssueNumber`, `PullRequestNumber`, `RepositorySlug`, `BranchName`, `LabelName`, `KanbanStatus`, `RiskImpact`, `RiskSeverity` 等）。
  - `core/entities/dto/`: VO と `readonly` プロパティで構成される層間データ転送オブジェクト群（トラッカー非依存の `Client*` DTO を定義する `ClientDto.ts` を含む）。
  - `core/entities/constants/` & `core/entities/errors/`: マジックナンバー・ラベル定数群、および `AppError` / `LogicResult<T>`（`ok` / `fail`）。
  - `core/entities/utility/`: 業務知識を持たない低レベル共通ユーティリティ（`Paths`, `TemplateRenderer`, `GitHubHttpClient`, `ShellExecutor`）。
- **`src/`（エンジン本体 6 レイヤー + InversifyJS DI + 互換起動シム）**:
  - 各層は **`interfaces/I*.ts`（抽象）** と **`implement/*.ts`（`@injectable()` 具象）** に分離し、具象クラスは他層の `implement/*` を直接 `import` せず `interfaces/I*.ts` と `core/` のみを参照すること（依存性の逆転）。具象のバインドは `src/di.config.ts`（+ `src/DITypes.ts`）に集約する。
  - `src/router/`: ワークフローの起動受付（`Client -> Handler`）。`WorkflowContextLoader` が `IClientRunContext`（イベントペイロード・実行環境・設定）を優先読み取りし、イベント未収録の関連情報のみ `IClient*Api` で補完して VO/DTO に変換し `WorkflowRouter` から `I*Handler` を起動する（カンバン状態は読み取らない）。
  - `src/handler/`: ワークフロー全体の動きの制御（司令塔）。`I*Logic`・`IClaudeRepository`・`I*Presenter` を `@inject()` で受け取り進行・`Wait` 退避・親 Project 統合進行を制御する。
  - `src/presenter/`: ワークフローの外部変更・表示整形（`Handler -> Client`）。テンプレート整形を行い、`IClient*Api` / `IClientRunContext` を通じて Issue / PR / ラベル / カンバンボード / ワークフロー出力の更新を専任で行う。
  - `src/client/`: 外部トラッカー・CI 実行基盤との接続アダプタ層（`Router / Presenter -> External`）。`interfaces/IClient*.ts`（`IClientIssueApi`, `IClientPullRequestApi`, `IClientLabelApi`, `IClientBoardApi`, `IClientRunContext`）でクライアント非依存の契約を公開し、`implement/GitHub*.ts`（`GitHubIssueApi`, `GitHubPullRequestApi`, `GitHubLabelApi`, `GitHubProjectBoardApi`, `GitHubActionsRunContext`）に GitHub 固有の REST パス・GraphQL クエリ・`$GITHUB_EVENT_PATH` / `GITHUB_*` 環境変数・`GitHubHttpError` ステータス判定を閉じ込める。`src/client/` は `core/` と自身の `interfaces/` のみに依存し、他層（`router` / `handler` / `presenter` / `repository` / `logic`）には依存しない。
  - `src/repository/`: Claude との接続専任（`Handler <-> Claude`）。Anthropic OIDC 認証と Claude Code CLI（JSON 推論 / Agent 編集）実行のみを担う。
  - `src/logic/`: どことも接続しない純粋関数クラス群（`Handler <-> Logic`）。外部 I/O（FS / HTTP / Shell / `process.env`）は一切禁止し、`tests/` で単体テストを書くこと。
  - `src/stages/`: `.github/workflows/reusable-*.yml` から起動されるエントリポイント（`ensureEngineTsconfig` 実行後に `src/di.config.ts` の `runWorkflowStage` へ委譲する薄い起動シムとし、コンテナ構築や `IWorkflowRouter` 解決は Composition Root に集約する）。
- **client 層の命名規約・参照制限・対象外スコープ**:
  - **命名規約（`Client*` / `IClient*` / `GitHub*`）**: トラッカー／実行基盤に依存しないインターフェースと DTO には `IClient*` / `Client*` プレフィックス（例: `IClientIssueApi`, `IClientRunContext`, `ClientIssueDto`, `ClientItemStateDto`）を付け、GitHub 依存の具象クラスには `GitHub*` プレフィックス（例: `GitHubIssueApi`, `GitHubProjectBoardApi`, `GitHubActionsRunContext`）を付ける。
  - **参照制限**: `src/router/` と `src/presenter/` は `src/client/interfaces/IClient*.ts` と `core/entities/dto/ClientDto.ts` の `Client*` DTO だけに依存し、GitHub API エンドポイント・GraphQL・`GITHUB_*` 環境変数を直接扱わない。`core/entities/utility/GitHubHttpClient.ts`（`GitHubHttpClient` / `IGitHubHttpClient` / `GitHubHttpError`）を参照してよいのは `src/client/implement/**`（client 具象）と Composition Root（`src/di.config.ts`）だけである。
  - **対象外**: ハンドラ内等で `ShellExecutor` を通じて実行する Git シェルコマンド（`git fetch` / `rebase` / `diff` / `commit` / `push` 等）は Git 標準操作であり、client 層には移さない。
- **`prompts/` / `templates/`**: Claude Code プロンプト（`prompts/*.md`）、Issue/PR 本文テンプレート（`templates/github/**`）、および導入先リポジトリ向けスターター一式（`templates/caller-repo/**`）。公開仕様や設定項目を追加・変更した場合は `templates/caller-repo/**` と `README.md` の整合も保つこと。
- **TypeScript 記述ルール**:
  - 相対インポートには必ず `.ts` 拡張子を明記すること（例: `import { ... } from "../../../core/entities/vo/index.ts";`）。
  - 型のみのインポートには `import type` を使用すること（`verbatimModuleSyntax: true`）。
  - 仕様書（Issue 本文）に記載されたスコープ外のファイルのリファクタリングや無関係なフォーマット変更を含めないこと。

## 3. ブランチ運用・自動実装のリスク判定と保護領域（変更禁止パス）
<<<<<<< HEAD
- **ブランチ命名規則**: `.github/toheros.config.json` の `branches.*` に従い、親 `Project` の統合ブランチは `feature/base-issue-<親Issue番号>`、単体／子 Issue の作業ブランチは `feature/issue-<Issue番号>` とします。
- AI 自動実装の対象は **`AI` ラベルが付与され、かつ `(Impact, Severity)` が `.github/toheros.config.json` の `guardrails.riskMatrix` で許可されたセル（デフォルト: `Low×Low` / `Low×Medium` / `Medium×Low`）のタスクのみ** です。
- 1 PR あたりの変更規模上限（仕様作成・Project 分割の見積もり基準 `gate1`: `maxChangedFiles: 12` / `maxChangedLines: 400`、PR 実差分監査 `gate2`: `maxChangedFiles: 15` / `maxChangedLines: 500`）を厳守してください。
- `.github/toheros.config.json` の `guardrails.protectedGlobs` に指定された保護領域（本リポジトリ自身の `.github/**`、`**/Dockerfile`、`package.json`、ロックファイル）は **絶対に変更しないでください**（加えて、本リポジトリでは導入先が実行するスターターワークフロー `templates/caller-repo/.github/workflows/**` と、AI 実行環境のセキュリティ境界を担うコード（`core/entities/utility/ShellExecutor.ts` / `core/entities/utility/UntrustedExecution.ts` / `src/repository/**` / `src/router/implement/WorkflowRouter.ts`）も保護対象です。`templates/caller-repo/.github/` 配下のそれ以外のファイルは編集可能です）。
=======
- **ブランチ命名規則**: `.github/toheros.config.json` の `branches.*` に従い、親 `Project` の統合ブランチは `feature/base-issue-<親Issue番号>`、単体／子 Issue の作業ブランチは `feature/issue-<Issue番号>` とします。
- AI 自動実装の対象は **`AI` ラベルが付与され、かつ `(Impact, Severity)` が `.github/toheros.config.json` の `guardrails.riskMatrix` で許可されたセル（デフォルト: `Low×Low` / `Low×Medium` / `Medium×Low`）のタスクのみ** です。
- 1 PR あたりの変更規模上限（仕様作成・Project 分割の見積もり基準 `gate1`: `maxChangedFiles: 12` / `maxChangedLines: 400`、PR 実差分監査 `gate2`: `maxChangedFiles: 15` / `maxChangedLines: 500`）を厳守してください。
- `.github/toheros.config.json` の `guardrails.protectedGlobs` に指定された保護領域（本リポジトリ自身の `.github/**`、`**/Dockerfile`、`package.json`、ロックファイル）は **絶対に変更しないでください**（加えて、本リポジトリでは導入先が実行するスターターワークフロー `templates/caller-repo/.github/workflows/**` と、AI 実行環境のセキュリティ境界を担うコード（`core/entities/utility/ShellExecutor.ts` / `core/entities/utility/UntrustedExecution.ts` / `src/repository/**` / `src/router/implement/WorkflowRouter.ts`）も保護対象です。`templates/caller-repo/.github/` 配下のそれ以外のファイルは編集可能です）。
>>>>>>> develop
- 既存のテストファイルや既存テストケース（`it()` / `test()`）を削除しないでください（新規テストケースの追加を必須とします）。
