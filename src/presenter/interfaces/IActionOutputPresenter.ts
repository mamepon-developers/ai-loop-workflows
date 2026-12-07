export interface IActionOutputPresenter {
  formatOutputs(outputs: Readonly<Record<string, string>>): string;
  writeOutputs(
    outputs: Readonly<Record<string, string>>,
    outputFilePath?: string,
  ): void;
}
