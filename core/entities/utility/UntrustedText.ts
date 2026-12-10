const FENCE_RUN_RE = /`{3,}/g;
const ZERO_WIDTH_SPACE = "​";

/**
 * コードフェンス内へ埋め込む信頼できない文字列（PR 差分等）から、フェンスを閉じられる
 * 3 連続以上のバッククォートを無害化する（途中にゼロ幅スペースを挿入）。
 */
export function neutralizeCodeFences(text: string): string {
  return text.replace(FENCE_RUN_RE, (run) =>
    run.split("").join(ZERO_WIDTH_SPACE),
  );
}
