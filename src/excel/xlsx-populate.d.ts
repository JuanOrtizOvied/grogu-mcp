declare module 'xlsx-populate' {
  interface Cell {
    value(): unknown;
    value(v: unknown): Cell;
    formula(): string | undefined;
  }
  interface Sheet {
    cell(ref: string): Cell;
  }
  interface Workbook {
    sheet(name: string): Sheet;
    outputAsync(): Promise<Buffer>;
  }
  interface XlsxPopulateStatic {
    fromFileAsync(path: string): Promise<Workbook>;
    fromDataAsync(data: Buffer | ArrayBuffer | Uint8Array): Promise<Workbook>;
  }
  const XlsxPopulate: XlsxPopulateStatic;
  export default XlsxPopulate;
}
