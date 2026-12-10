# CLAUDE.md — AI Loop Engineering Guidelines

このドキュメントは、Claude Code が本リポジトリで自律調査・自動実装・差分監査を行う際のプロジェクト規約を定義します。

## 1. 必須品質ゲートコマンド
コード変更後は必ずルートディレクトリで `.github/toheros.json` の `commands` に定義された以下のコマンドを実行し、すべてエラーゼロで通過させてください。

```bash
pnpm lint          # 静的解析・フォーマットチェック
pnpm typecheck     # 型チェック (tsc --noEmit 等)
pnpm build         # ビルド検証
pnpm test          # 単体テスト実行
```

## 2. アーキテクチャ・コーディング規約
<!-- プロダクト固有のディレクトリ構成・フレームワーク・設計規約に合わせて編集してください -->
- 既存のディレクトリ構造・命名規則・モジュール境界に従い、不要な依存パッケージの追加は行わないこと。
- 仕様書（Issue 本文）に記載されたスコープ外のファイルのリファクタリングや無関係なフォーマット変更を含めないこと。
- 機能追加・バグ修正を行う際は、対応する単体テストを追加または更新すること。

## 3. 自動実装のリスク判定と保護領域（変更禁止パス）
- AI 自動実装の対象は **`AI` ラベルが付与され、かつ `(Impact, Severity)` が `Low×Low` / `Low×Medium` / `Medium×Low` のタスクのみ** です。
- `.github/toheros.json` の `guardrails.protectedGlobs` に指定された保護領域（CI/CD ワークフロー、Dockerfile、DB マイグレーション、認証・認可基盤、パッケージ定義・ロックファイル等）は **絶対に変更しないでください**。
- 既存のテストファイルや既存テストケース（`it()` / `test()`）を削除しないでください（新規テストケースの追加は推奨）。

## 4. ブランチ運用（Project 統合ブランチ）
- ブランチ名は `.github/toheros.json` の `branches.*` 設定に従います（`{{ISSUE_NUMBER}}` が Issue 番号に置き換わります）。既定値は `branches.issue` / `branches.childIssue` が `ai/issue-{{ISSUE_NUMBER}}`、`branches.projectBase` が `ai/project-{{ISSUE_NUMBER}}` です。
- 単体 Issue の実装ブランチは `branches.issue` の名前（既定: `ai/issue-<番号>`）とし、PR はベースブランチ向けに作成されます。
- 親 Issue（`Project`）を子 Issue に分割すると、`branches.projectBase` の名前（既定: `ai/project-<親Issue番号>`）で統合ブランチが作成されます。子 Issue のブランチ（`branches.childIssue`、既定: `ai/issue-<番号>`）の PR はこの統合ブランチ向けに作成され、子 Issue の変更は統合ブランチ上に順に積み上がります。
- 子 Issue の PR は、統合ブランチ上の先行する子 Issue の変更を前提にしてよいですが、各 PR 単体で品質ゲートを通過させ、統合ブランチを常に動作可能な状態に保ってください。
- `branches.projectBase` で作られた統合ブランチを直接編集・リベース・強制 Push しないでください。
- すべての子 Issue が `Release` になると統合 PR（統合ブランチ → ベースブランチ）が作成されます。**統合 PR は人間がレビューしてマージします**（マージされた時点で親 Issue が `Done` になります）。

## 5. 言語・ロケール設定（i18n）
<<<<<<< HEAD
- Claude の出力言語（仕様書・PR 説明・監査コメントなどの自然文応答）と、エンジンの定型コメントおよび Issue / PR 内蔵テンプレートの表示言語は、`.github/toheros.json` の統合キー `language`（既定: `"ja"`）で決まります。`language` には 9 ロケール（`ja` / `en` / `zh-CN` / `zh-TW` / `es` / `fr` / `de` / `ko` / `pt`）の正規値または別名（`Japanese` / `日本語` / `en-US` / `Traditional Chinese` など）を指定でき、Claude には自然言語名（例: `ja` → `Japanese`）が渡されます。それ以外の自由記述の言語名（例: `Italian`）はそのまま Claude の出力言語になり、表示言語は英語（`en`）になります。旧キー `locale` は非推奨の互換キーで、有効な値なら表示言語として優先されます。
=======
- Claude の出力言語（仕様書・PR 説明・監査コメントなどの自然文応答）と、エンジンの定型コメントおよび Issue / PR 内蔵テンプレートの表示言語は、`.github/toheros.config.json` の統合キー `language`（既定: `"ja"`）で決まります。`language` には 9 ロケール（`ja` / `en` / `zh-CN` / `zh-TW` / `es` / `fr` / `de` / `ko` / `pt`）の正規値または別名（`Japanese` / `日本語` / `en-US` / `Traditional Chinese` など）を指定でき、Claude には自然言語名（例: `ja` → `Japanese`）が渡されます。それ以外の自由記述の言語名（例: `Italian`）はそのまま Claude の出力言語になり、表示言語は英語（`en`）になります。旧キー `locale` は非推奨の互換キーで、有効な値なら表示言語として優先されます。
>>>>>>> develop
- 新しく追加するコードコメントやテスト名はリポジトリの既存の慣習または `language` 設定に合わせ、既存コードの識別子・コメント・型名・ファイルパスの言語はスコープ外で勝手に変更しないでください。

## 6. 設定ファイルとプライベート運用
- 設定ファイルは `.github/toheros.json` です。旧名 `.github/ai-loop.config.json` も後方互換のフォールバックとして読み込まれますが、新規導入では `toheros.json` を使用してください。
- エンジンを private fork で運用する場合、`uses:` は `${{ }}` で変数化できないため、導入先ごとに `.github/workflows/*.yml` の `uses:` を fork に書き換えてください。`orchestrator-repo` は caller の `with:` または `vars.*` で渡す方式を維持し、private 側の Actions アクセス許可（Settings → Actions → General → Access）も設定してください。
