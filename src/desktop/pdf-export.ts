import { PDFDocument } from 'pdf-lib'

export async function buildPdf(pages: { png: Buffer; width: number; height: number }[]) {
  const pdf = await PDFDocument.create()
  for (const { png, width, height } of pages) {
    const image = await pdf.embedPng(png)
    const w = width * 0.75,
      h = height * 0.75
    pdf.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h })
  }
  return Buffer.from(await pdf.save())
}
