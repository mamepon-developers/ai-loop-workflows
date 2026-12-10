# セキュリティ調査レポート（親 Project #438 / 子 Issue #445）

本書は、AI ループ（Issue → 仕様 → 実装 → レビュー → デプロイ）に対するセキュリティ調査（子 Issue 1〜6）の結果を、観点 (a)〜(g) ごとに集約したものです。実装コードは変更していません。

> **注意**: 観点 (a)〜(g) は、直近のセキュリティ修正（#434 / #435）の分類に基づき以下のとおり定義しました。行番号は調査時点（`main` 相当）のものです。
> **「人間対応」** は、`guardrails.protectedGlobs`（`.github/**` / `templates/caller-repo/.github/workflows/**` / `core/entities/utility/ShellExecutor.ts` / `core/entities/utility/UntrustedExecution.ts` / `src/repository/**` / `src/router/implement/WorkflowRouter.ts` 等）に該当し、AI が変更できないため人間が実施する必要がある指摘を指します。

## 1. サマリ

| 観点 | 内容 | 懸念 | 最大重大度の目安 |
| :-- | :-- | :---: | :---: |
| (a) | 信頼できない入力（Issue / PR / コメント）経由のプロンプトインジェクション | 対策済み（残余あり） | Low |
| (b) | 秘密情報・トークンの子プロセス／ログへの露出 | 対策済み | Low |
| (c) | ガードレール（保護パス・規模上限）の迂回 | 対策済み（残余あり） | Medium |
| (d) | GitHub App / PAT トークンの権限範囲 | 懸念あり | Medium |
| (e) | ワークフロー・エンジンの供給チェーン（参照固定） | 懸念あり | Medium |
| (f) | デプロイ経路（SSH 鍵・known_hosts・Environment） | 対策済み（残余あり） | Low |
| (g) | git 設定・フック経由の権限昇格／コマンド実行 | 対策済み | Low |

## 2. 観点別の調査結果

### (a) 信頼できない入力経由のプロンプトインジェクション — 対策済み（残余あり）
- 確認根拠:
  - `core/entities/constants/WorkflowDefaultsConst.ts:72-77` — 信頼済み `author_association` を `OWNER` / `MEMBER` / `COLLABORATOR` に限定。
  - `src/router/implement/WorkflowContextLoader.ts:319-328` — レビュー／インラインコメントを信頼済み作成者または bot に限定してから Claude へ渡す。
  - `src/logic/implement/KanbanLogic.ts:103,120` — 信頼判定ロジック（純粋関数）。
- 脅威シナリオ: 外部コントリビュータが Issue/PR コメントに指示を埋め込み、AI に保護領域の改変や情報送出をさせる。
- 指摘 (a-1)【残余】: `issues: labeled` トリガー（`.github/workflows/implementer.yml:3-5`）では、Issue 本文は信頼済みラベル付与者が `AI` を付ける前提であり、本文自体の作成者検証はコード上確認できない。
- 重大度の目安: Low（ラベル付与権限が書き込み権限者に限られるため）。
- 修正方針: Issue 本文・タイトルについても作成者の `author_association` を検証し、未信頼の場合は本文をプロンプトに含めない（`WorkflowContextLoader.ts` ＝ AI 対応可）。

### (b) 秘密情報・トークンの子プロセス／ログへの露出 — 対策済み
- 確認根拠:
  - `core/entities/utility/UntrustedExecution.ts:21-36` — `sanitizeEnvForUntrusted` が GH_TOKEN / PAT / OIDC / デプロイ秘密を除去（接尾辞パターンも適用）。
  - `.github/workflows/reusable-implementer.yml:191-193` — Claude 用環境にはエンジン側でのみトークンを渡し、子プロセスへは除去後の env を渡す設計。
  - `src/repository/implement/ClaudeRepositoryImpl.ts:220-229` — ツールを `--tools` / `--allowedTools` で明示制限。
- 脅威シナリオ: AI が実行するシェルが `env` を読み取りトークンを外部送信する。
- 重大度の目安: Low。修正は不要（回帰防止として `tests/security-hardening-high.test.ts` が存在）。

### (c) ガードレール（保護パス・規模上限）の迂回 — 対策済み（残余あり）
- 確認根拠:
  - `src/handler/implement/ImplementHandler.ts:272` / `src/handler/implement/RevisePrHandler.ts:178` / `src/handler/implement/PromoteReleaseHandler.ts:229` — push 前に `protectedGlobs` 一致を拒否。
  - `src/logic/implement/DiffGuardrailLogic.ts:148-149` — glob 判定ロジック。
  - PR ステージの設定は base ブランチから読み込み（#434）。
- 脅威シナリオ: AI が `ai-loop.config.json` を書き換えて保護パスを空にする、あるいはシンボリックリンク／リネーム経由で保護パスへ書き込む。
- 指摘 (c-1)【残余】: リネーム・シンボリックリンク・大文字小文字違いパスでの `protectedGlobs` 迂回可否を網羅するテストが十分とは確認できなかった。
- 重大度の目安: Medium。
- 修正方針: `git diff --name-status -M` のリネーム元・先の両方を判定対象にし、`DiffGuardrailLogic` にテストを追加（AI 対応可）。

### (d) GitHub App / PAT トークンの権限範囲 — 懸念あり
- 確認根拠:
  - `.github/workflows/reusable-implementer.yml:76-78,83-100` — App トークンはリポジトリ限定（`repositories:`）だが、`PROJECT_PAT` / `github.token` へのフォールバックが残る（100 行目、192-193 行目）。
- 指摘 (d-1): PAT フォールバック時は最小権限が保証されず、リポジトリ横断の権限を持つ PAT が AI ループに渡り得る。
- 脅威シナリオ: 広範囲スコープの PAT を設定した導入先で、AI が実行する push/API 呼び出しが他リポジトリへ影響する。
- 重大度の目安: Medium。
- 修正方針: README に Fine-grained PAT（対象リポジトリ限定）を必須と明記、または PAT フォールバックを廃止。**人間対応**（`.github/workflows/reusable-*.yml` および `templates/caller-repo/.github/workflows/**` は保護パス）。README 追記は AI 対応可。

### (e) ワークフロー・エンジンの供給チェーン — 懸念あり
- 確認根拠:
  - `.github/workflows/implementer.yml:23,27` および `templates/caller-repo/.github/workflows/implementer.yml:23,27` — エンジンをリリースタグ `v1.0.0` に固定（#435）。
  - `.github/workflows/reusable-implementer.yml:83,97,112,170,178` — サードパーティ／公式アクションを `@v2` / `@v4` のメジャータグで参照し、コミット SHA 固定ではない。
- 指摘 (e-1): アクションがコミット SHA で固定されておらず、タグ付け替えの影響を受ける。
- 指摘 (e-2): エンジンのタグ（`v1.0.0`）自体が可変であり、タグ保護ルールの有無は本調査では確認できない。
- 脅威シナリオ: 上流アクションまたはエンジンタグが改ざんされ、`GH_APP_PRIVATE_KEY` 等のシークレットを窃取するコードが実行される。
- 重大度の目安: Medium。
- 修正方針: 全 `uses:` をコミット SHA に固定（コメントでタグ併記）、Dependabot（github-actions）で更新、リリースタグに保護ルールを設定。**人間対応**（`.github/**` および `templates/caller-repo/.github/workflows/**` が保護パス）。

### (f) デプロイ経路 — 対策済み（残余あり）
- 確認根拠: `.github/workflows/reusable-deploy-and-loop.yml:61-62,76-85,88-93` — `DEPLOY_SSH_KNOWN_HOSTS` による厳格なホスト鍵検証、鍵は ssh 呼び出し時のみ書き出して直後に削除、`deploy-environment` による承認者・ブランチ制限（#435）。
- 指摘 (f-1)【残余】: `DEPLOY_SSH_KNOWN_HOSTS` 未設定時の挙動（検証が緩むか否か）と `deploy-environment` 空（Environment なし）が既定のまま運用できる。
- 脅威シナリオ: 未設定のまま運用され、中間者攻撃または承認なしデプロイが成立する。
- 重大度の目安: Low。
- 修正方針: 未設定時は fail-closed にし、README で Environment 設定を推奨から必須へ引き上げる。ワークフロー変更は **人間対応**、README は AI 対応可。

### (g) git 設定・フック経由の権限昇格 — 対策済み
- 確認根拠:
  - `core/entities/utility/UntrustedExecution.ts:83-100,172` — agent / 品質ゲート実行前後で git config・hooks をスナップショット・復元。
  - `.github/workflows/reusable-implementer.yml:97-100` — `persist-credentials: false` と env 限定の credential helper。
  - `core/entities/utility/ShellExecutor.ts` — 子プロセス実行を一箇所に集約。
- 脅威シナリオ: AI が `.git/hooks` や `core.sshCommand` を書き換え、親プロセスの `git push`（トークン保持）時に任意コードを実行。
- 重大度の目安: Low。修正は不要（これらのファイルは保護パス。変更が必要になれば **人間対応**）。

## 3. 指摘一覧

| ID | 観点 | 重大度 | 該当ファイル・行 | 保護パス / 対応主体 |
| :-- | :-- | :---: | :-- | :-- |
| a-1 | (a) | Low | `.github/workflows/implementer.yml:3-5`, `src/router/implement/WorkflowContextLoader.ts` | コード側は AI 対応可 |
| c-1 | (c) | Medium | `src/logic/implement/DiffGuardrailLogic.ts:148-149` | AI 対応可 |
| d-1 | (d) | Medium | `.github/workflows/reusable-implementer.yml:100,192-193` | **人間対応**（README は AI 可） |
| e-1 | (e) | Medium | `.github/workflows/reusable-*.yml`（`uses:` 全般） | **人間対応** |
| e-2 | (e) | Low | `*/implementer.yml:23,27` | **人間対応**（リポジトリ設定） |
| f-1 | (f) | Low | `.github/workflows/reusable-deploy-and-loop.yml:61-85` | **人間対応**（README は AI 可） |

## 4. 子 Issue 候補一覧

| # | タイトル案 | リスク判定案 (Impact × Severity) | 変更規模見積もり | 対応主体 |
| :-: | :-- | :-- | :-- | :-- |
| 1 | fix(security): リネーム／シンボリックリンク経由の保護パス迂回を検知する | Low × Medium | 2〜3 ファイル・約 120 行（`DiffGuardrailLogic` + テスト） | AI 可 |
| 2 | fix(security): Issue 本文・タイトルの作成者検証を追加する | Low × Medium | 2〜3 ファイル・約 100 行（`WorkflowContextLoader` + テスト） | AI 可 |
| 3 | docs: PAT を Fine-grained・対象リポジトリ限定に統一し、デプロイ Environment 設定を必須化する | Low × Low | 1 ファイル（`README.md`）・約 30 行 | AI 可 |
| 4 | chore(security): 全 `uses:` をコミット SHA 固定し Dependabot を導入する | Medium × Medium | 約 20 ファイル（`.github/**`、`templates/caller-repo/.github/workflows/**`） | **人間対応**（保護パス） |
| 5 | chore(security): PAT フォールバック廃止、`DEPLOY_SSH_KNOWN_HOSTS` 未設定時の fail-closed 化 | Medium × Medium | 約 10 ファイル（reusable ワークフロー） | **人間対応**（保護パス） |
| 6 | chore(security): エンジンのリリースタグ保護ルールを設定する | Low × Low | リポジトリ設定のみ | **人間対応** |

## 5. 補足
- 本調査は静的確認に基づく。#434 / #435 の回帰テストは `tests/security-hardening-high.test.ts` と `tests/caller-repo-template.test.ts` に存在する。
- 行番号はコード変更により変動するため、着手時に再確認すること。
