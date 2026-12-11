/** 関門② CI 失敗詳細の最大文字数 */
export const CI_FAILURE_DETAIL_MAX_LENGTH = 500;

/**
 * CI 失敗詳細をコードブロックへ整形する（空・未指定は空文字）。
 * 長さ上限で切り詰め、コードブロックを壊す連続バッククォートは無害化する。
 */
export const formatCiFailureDetail = (detail?: string | null): string => {
  const trimmed = typeof detail === "string" ? detail.trim() : "";
  if (!trimmed) return "";
  const cut =
    trimmed.length > CI_FAILURE_DETAIL_MAX_LENGTH
      ? `${trimmed.slice(0, CI_FAILURE_DETAIL_MAX_LENGTH)}…`
      : trimmed;
  return `\n\n\`\`\`\n${cut.replaceAll("```", "'''")}\n\`\`\``;
};
