# `ai-loop-workflows`

**GitHub Projects v2（カンバン）× GitHub Actions × Claude Code による自律型ループエンジニアリング共通ワークフロー基盤**

`ai-loop-workflows` は、人間と AI エージェントがカンバンを介して協調し、**`Ready` から `Release` までのステータス進行を AI が自動実行し、人の判断が必要な事象はすべて `Wait` へエスカレーションする** Reusable Workflows ＆ TypeScript エンジンです。

---

## 1. カンバン 7 ステータス定義と AI / 人間の責務境界

| ステータス | 操作主体 | 役割・遷移ルール |
| :--- | :---: | :--- |
| **`Backlog`** | 👤 人間 (+ AI調査) | タイトルのみで Issue が置かれる初期レーン。AI が事前調査して仕様書と初期 `Impact`/`Severity` を記載する（AI は勝手に `Ready` へは進めない）。 |
| **`Ready`** | 👤 **人間が移動** | 人間が仕様書を確認・合意し、AI 自動実行の **GO サイン** を出すレーン（`status:ready` ラベル付与で自動実装が開始）。 |
| **`InProgress`** | 🤖 **AI 自動移動** | `Ready` のタスクが `impact:low` × `severity:low` の場合、AI が自ら `InProgress` に移動して実装・テストを実行する。 |
| **`InReview`** | 🤖 **AI 自動移動** | 実装完了・PR 作成後に AI が `InReview` へ移動し、機械的ガードレール＋AI 実差分監査を実施して人間のレビューを待つ。 |
| **`Release`** | 🤖 **AI 自動移動（終点）** | `auto-release:eligible` の PR を人間が **Approve** すると、AI が自動マージして `Release` へ移動し、本番スモーク検証を実行する（※AI の前方ステータス自動移動はここまで）。 |
| **`Done`** | 👤 **人間が移動** | `Release` 検証済みの変更を人間が最終確認し、完了（Close）とする最終レーン。 |
| **`Wait`** | 🤖 **AI エスカレーション** | **人の判断が必要な事柄が発生した際の退避レーン**（要件不明確、中〜高リスク判定、実装/テストエラー、保護パス変更・行数超過、Release 疎通検証失敗など）。 |

---

## 2. 状態遷移フロー図（Mermaid）

```mermaid
flowchart LR
    B["Backlog<br/>(AI仕様調査)"] -->|"👤 人間が仕様確認し<br/>status:ready 付与"| RD["Ready"]
    RD -->|"🤖 Low×Low 確認"| IP["InProgress<br/>(AI実装・テスト)"]
    IP -->|"🤖 PR作成"| IR["InReview<br/>(AI差分監査)"]
    IR -->|"👤 人間 Approve<br/>🤖 自動マージ"| REL["Release<br/>(スモーク検証 & 次Issue探索)"]
    REL -->|"👤 人間が最終確認"| DN["Done"]
    REL -.->|"↺ 新規改善タネ起票"| B

    B -.->|"⚠️ 仕様に要判断事項"| W["Wait<br/>(人の判断待ち)"]
    RD -.->|"⚠️ Medium/High リスク"| W
    IP -.->|"⚠️ 実装/テスト失敗"| W
    IR -.->|"🛑 保護パス変更・差分拡大"| W
    REL -.->|"❌ デプロイ疎通失敗"| W
    W -.->|"👤 人間が判断・修正し<br/>status:ready 再付与"| RD
```

---

## 3. アーキテクチャ・ディレクトリ構成（TypeScript 6層設計）

```text
ai-loop-workflows/
├── .github/workflows/                       # [1. Workflow Layer] 宣言的オーケストレーションのみ
│   ├── reusable-spec-writer.yml             # Backlog: 事前調査・仕様策定 (不明確時は Wait)
│   ├── reusable-implementer.yml             # Ready -> InProgress -> InReview (非Low・失敗時は Wait)
│   ├── reusable-review-gate.yml             # InReview: CI・差分監査 (違反時は Wait)
│   ├── reusable-approve-release.yml         # InReview -> Release: Approve による自動マージ
│   └── reusable-deploy-and-loop.yml         # Release: 疎通検証 & Backlog への次期Issue起票 (失敗時は Wait)
│
├── src/
│   ├── types/domain.ts                      # 全レイヤー共通のドメイン型・7ステータス定義
│   ├── stages/                              # [2. Stage UseCases] 各フェーズ進行ロジック
│   ├── policies/                            # [3. Policy Layer] 純粋判定ロジック (単体テスト対象)
│   └── core/                                # [4. Core Adapter Layer] 外部I/O・実行基盤アダプタ
├── prompts/                                 # [5. Prompt Layer] Claude Code 指示プロンプト
├── templates/                               # [6. Presentation Layer] Issue / PR コメントテンプレート
├── actions/                                 # Composite Actions (project-sync / guardrail-check)
└── tests/                                   # 単体テストスイート (`npm test`)
```

---

## 4. 呼び出し元リポジトリの設定例（`.github/ai-loop.config.json`）

ボード情報はすべて呼び出し元リポジトリ側で保持します：

```json
{
  "board": {
    "owner": "<github-owner>",
    "projectNumber": 2,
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

---

## 5. ローカル検証コマンド

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # Node native TypeScript test runner
```
