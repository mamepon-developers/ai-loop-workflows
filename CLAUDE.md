# CLAUDE.md — `ai-loop-workflows` Engineering Guidelines

このドキュメントは、Claude Code が本リポジトリ（`ai-loop-workflows` 自身）で自律調査・Project タスク分割・自動実装・差分監査を行う際のプロジェクト規約を定義します。

## 1. 必須品質ゲートコマンド
本リポジトリは Node.js 24 のネイティブ TypeScript 実行（`--experimental-strip-types`）を採用しており、ビルド成果物生成ステップはありません。コード変更後は必ずルートディレクトリで以下の品質ゲートを実行し、すべてエラーゼロで通過させてください。

```bash
npm run typecheck  # 型チェック (tsc --noEmit)
npm test           # 単体テスト実行 (node --experimental-strip-types --test tests/*.test.ts)
```

## 2. ディレクトリ構成とアーキテクチャ規約
- **`src/types/domain.ts`**: 全体で共有するドメイン型・設定型・8ステータス定義（`Project` / `Backlog` / `Ready` / `InProgress` / `InReview` / `Release` / `Wait` / `Done`）。
- **`src/core/`**: 外部 I/O・共通基盤（`constants.ts`, `config-loader.ts`, `github-client.ts`, `claude-runner.ts`, `oidc-auth.ts`, `shell-runner.ts`, `template-engine.ts`, `paths.ts`）。マジックナンバーやラベル文字列は `constants.ts` に集約する。
- **`src/policies/`**: 副作用を持たない純粋な判定ロジック（`risk-policy.ts`, `diff-guardrail-policy.ts`）。新しい判定条件や分岐を追加する際は必ずここに純粋関数として切り出し、`tests/` で単体テストを書くこと。
- **`src/stages/`**: 各ワークフローステージのエントリポイント（`sync-kanban.ts`, `reconcile-kanban.ts`, `decompose-project.ts`, `write-spec.ts`, `implement.ts`, `evaluate-gate.ts`, `revise-pr.ts`, `promote-release.ts`, `deploy-and-discover.ts`）。
- **`prompts/` / `templates/`**: Claude Code プロンプト（`prompts/*.md`）、Issue/PR 本文テンプレート（`templates/github/**`）、および導入先リポジトリ向けスターター一式（`templates/caller-repo/**`）。公開仕様や設定項目を追加・変更した場合は `templates/caller-repo/**` と `README.md` の整合も保つこと。
- **Node.js 24 TypeScript 実行ルール**:
  - 相対インポートには必ず `.ts` 拡張子を明記すること（例: `import { ... } from "../core/constants.ts";`）。
  - 型のみのインポートには `import type` を使用すること（`--experimental-strip-types` 実行時のランタイムエラー防止）。
  - 外部 npm ランタイム依存パッケージは追加せず、Node.js 標準モジュール（`node:fs`, `node:child_process`, `node:test`, `node:assert/strict`, グローバル `fetch` 等）で実装すること。
- 仕様書（Issue 本文）に記載されたスコープ外のファイルのリファクタリングや無関係なフォーマット変更を含めないこと。

## 3. 自動実装のリスク判定と保護領域（変更禁止パス）
- AI 自動実装の対象は **`AI` ラベルが付与され、かつ `(Impact, Severity)` が `.github/ai-loop.config.json` の `guardrails.riskMatrix` で許可されたセル（デフォルト: `Low×Low` / `Low×Medium` / `Medium×Low`）のタスクのみ** です。
- 1 PR あたりの変更ファイル数上限（`maxChangedFiles: 12`）および変更行数上限（`maxChangedLines: 400`）を厳守してください。
- `.github/ai-loop.config.json` の `guardrails.protectedGlobs` に指定された保護領域（本リポジトリ自身の `.github/**`、`**/Dockerfile`、`package.json`、ロックファイル）は **絶対に変更しないでください**（なお、`templates/caller-repo/.github/**` 配下のスターターテンプレートは保護対象外のため編集可能です）。
- 既存のテストファイルや既存テストケース（`it()` / `test()`）を削除しないでください（新規テストケースの追加を必須とします）。
