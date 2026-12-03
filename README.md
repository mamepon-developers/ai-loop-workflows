# `ai-loop-workflows` — Modular TypeScript Autonomous Loop Engineering Hub

GitHub Projects v2（カンバン）× GitHub Actions × **Claude Code** を組み合わせ、**「Issue事前調査 → 低リスク自動実装 → 実差分リスク再評価 → 人間Approveによる自動Release＆疎通検証 → 次期改善Issueの自動起票」** を提供する TypeScript 製・再利用可能（Reusable Workflows）基盤です。

Node.js ネイティブ TypeScript 実行（Type Stripping）に準拠しており、GitHub Actions ランナー上でビルド待ち時間ゼロで直接 `.ts` モジュールを実行しつつ、開発時は `tsc --noEmit`（`strict: true`）で厳格に型検査できます。

---

## モジュール・レイヤー構成

```text
ai-loop-workflows/
├── .github/workflows/                       # [1. Workflow Layer] 宣言的オーケストレーションのみ (各64〜81行)
│   ├── reusable-01-spec-writer.yml          # Stage 01 起動ラッパ
│   ├── reusable-02-implementer.yml          # Stage 02 起動ラッパ
│   ├── reusable-03-review-gate.yml          # Stage 03 起動ラッパ
│   ├── reusable-04-approve-release.yml      # Stage 04 起動ラッパ
│   └── reusable-05-deploy-and-loop.yml      # Stage 05 起動ラッパ
│
├── src/
│   ├── types/
│   │   └── domain.ts                        # 全レイヤー共通のドメイン型・インターフェース定義
│   ├── stages/                              # [2. Stage UseCases] カンバン各レーンの進行シナリオ
│   │   ├── 01-write-spec.ts                 # Backlog: 事前調査・仕様策定・初期リスク反映
│   │   ├── 02-implement.ts                  # Inprogress: Eligibility確認・実装・品質検証・PR作成
│   │   ├── 03-evaluate-gate.ts              # Review: CI・機械ガードレール・AI差分監査・Gate判定
│   │   ├── 04-promote-release.ts            # Approve -> Release: 昇格判定・自動 Squash Merge
│   │   └── 05-deploy-and-discover.ts        # Release -> Done & Loop: スモーク検証・次期Issue起票
│   ├── policies/                            # [3. Policy Layer] 副作用ゼロの純粋判定関数 (単体テスト対象)
│   │   ├── risk-policy.ts                   # Gate 1/2/3 の合否判定・ループ起票クォータ判定
│   │   └── diff-guardrail-policy.ts         # 保護パスGlob・ファイル数/行数上限・既存テスト削除検知
│   └── core/                                # [4. Core Adapter Layer] 共通インフラ抽象基盤
│       ├── config-loader.ts                 # ai-loop.config.json ローダ & デフォルト正規化
│       ├── template-engine.ts               # 1パス安全プレースホルダ描画エンジン
│       ├── claude-runner.ts                 # Claude Code CLI 実行 & ジェネリクス JSON 抽出アダプタ
│       ├── github-client.ts                 # GitHub REST / GraphQL (Projects v2) 型付きクライアント
│       ├── shell-runner.ts                  # Corepack / 品質ゲート / Git 実行ヘルパ
│       └── paths.ts                         # エンジンルート解決
│
├── prompts/                                 # [5. Prompt Layer] AI 指示プロンプト定義 (Markdown)
├── templates/                               # [6. Presentation Layer] Issue / PR 投稿用テンプレート (Markdown)
├── actions/                                 # Composite Actions (project-sync / guardrail-check)
└── tests/                                   # TypeScript 単体テストスイート (`npm test`)
    ├── guardrail-check.test.ts
    ├── risk-policy.test.ts
    └── template-and-parser.test.ts
```

---

## ローカル検証（型チェック＆単体テスト）

```bash
npm install
npm run typecheck   # tsc --noEmit (strict + erasableSyntaxOnly)
npm test            # Node native TypeScript test runner
```
