const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const markers = require("../omr/markers.json");
const { adaptiveLayout } = require("./omr-adaptive-layout");
const { AppError } = require("../utils/errors");

async function makeAdaptivePDF(
  exam,
  { count = 6, form = "A", questions },
  qrPayload,
  registerSheets,
) {
  if (!Number.isInteger(count) || count < 1 || count > 500)
    throw new AppError("Indica entre 1 y 500 cartillas.");
  const spec = adaptiveLayout(exam.definition),
    layout = spec.pages[0],
    items = Array.from({ length: count }, (_, i) => ({
      id: randomUUID(),
      number: i + 1,
    }));

  const doc = new PDFDocument({
      autoFirstPage: false,
      info: { Title: `Cartillas - ${exam.titulo}` },
    }),
    chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on("data", (b) => chunks.push(b));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const prefs = doc.ref({ Duplex: "Simplex", PrintScaling: "None" });
  doc._root.data.ViewerPreferences = prefs;

  const text = (
    value,
    x,
    y,
    size = 5,
    width = 100,
    bold = false,
    height = 12,
  ) =>
    doc
      .fillColor("black")
      .font(bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(size)
      .text(String(value), x, y, { width, height, lineBreak: false });

  const circle = (opt, label) => {
    doc
      .strokeColor("#555555")
      .lineWidth(0.35)
      .circle(opt.x, opt.y, opt.radius)
      .stroke();
    if (label !== undefined) {
      const fSize = opt.fontSize || 4.4;
      doc
        .fillColor("black")
        .font("Helvetica")
        .fontSize(fSize)
        .text(label, opt.x + opt.radius + 1, opt.y - fSize * 0.4, {
          width: Math.max(4, fSize + 1),
          height: fSize + 2,
          align: "left",
          lineBreak: false,
        });
    }
  };

  function draw(item) {
    for (const m of layout.markers) {
      const cell = m.size / 6;
      for (let r = 0; r < 6; r++)
        for (let c = 0; c < 6; c++)
          if (markers[m.id][r][c])
            doc
              .fillColor("black")
              .rect(
                m.x - m.size / 2 + c * cell,
                m.y - m.size / 2 + r * cell,
                cell,
                cell,
              )
              .fill();
    }

    const { header, footer, identification } = layout;
    doc.image(
      path.join(__dirname, "../../Public/img/logo-examen.png"),
      header.logo.x,
      header.logo.y,
      { width: header.logo.width, height: header.logo.height },
    );
    text(
      exam.titulo,
      header.title.x,
      header.title.y,
      header.title.size,
      header.title.width,
      true,
      header.title.height,
    );
    text(
      `${questions} | Versión ${form}`,
      header.subtitle.x,
      header.subtitle.y,
      header.subtitle.size,
      header.subtitle.width,
    );
    text(
      `Cartilla ${item.number} | Control ${item.id.slice(-8)}`,
      header.control.x,
      header.control.y,
      header.control.size,
      header.control.width,
    );

    const matrix = QRCode.create(qrPayload(item.id, 1, layout.version), {
        errorCorrectionLevel: "M",
      }).modules,
      cell = layout.qr.size / (matrix.size + 8);
    doc
      .fillColor("white")
      .rect(layout.qr.x, layout.qr.y, layout.qr.size, layout.qr.size)
      .fill();
    for (let r = 0; r < matrix.size; r++)
      for (let c = 0; c < matrix.size; c++)
        if (matrix.get(r, c))
          doc
            .fillColor("black")
            .rect(
              layout.qr.x + (c + 4) * cell,
              layout.qr.y + (r + 4) * cell,
              cell,
              cell,
            )
            .fill();

    text(
      identification.codeLabel.text,
      identification.codeLabel.x,
      identification.codeLabel.y,
      identification.codeLabel.size,
      identification.codeLabel.width,
      true,
    );
    for (const column of identification.columns) {
      doc
        .strokeColor("#555555")
        .lineWidth(0.35)
        .rect(column.box.x, column.box.y, column.box.width, column.box.height)
        .stroke();
      for (const opt of column.options) circle(opt, opt.option);
    }

    for (const field of identification.fields) {
      text(field.label, field.x, field.y, identification.areaLabel.size, field.width, true);
      doc
        .strokeColor("#777777")
        .lineWidth(0.35)
        .moveTo(field.x, field.lineY)
        .lineTo(field.x + field.width, field.lineY)
        .stroke();
    }

    if (identification.areaLabel.text)
      text(
        identification.areaLabel.text,
        identification.areaLabel.x,
        identification.areaLabel.y,
        identification.areaLabel.size,
        identification.areaLabel.width,
        true,
      );
    if (identification.areas.length) {
      for (const opt of identification.areas) {
        circle(opt);
        text(
          opt.option,
          opt.x + opt.radius + 2,
          opt.y - (opt.fontSize || 4.5) * 0.45,
          opt.fontSize || 4.5,
          opt.labelWidth,
        );
      }
    } else if (identification.singleAreaText) {
      const sa = identification.singleAreaText;
      text(sa.text, sa.x, sa.y, sa.size, sa.width);
    }

    for (const h of layout.headings) {
      if (!h.labelOnly) {
        doc
          .fillColor("#eeeeee")
          .rect(h.x - 1, h.y - 1, h.width, h.height)
          .fill();
        doc
          .fillColor("black")
          .font("Helvetica-Bold")
          .fontSize(h.fontSize || 5.2)
          .text(h.name, h.x, h.y, {
            width: h.width - 2,
            height: h.height - 6,
            lineGap: 0,
          });
      }
      for (let i = 0; i < 5; i++)
        text(
          "ABCDE"[i],
          h.answerX + i * h.pitch - 1.5,
          h.y + h.height - 5,
          h.optionFontSize || 3.5,
          5,
          false,
          6,
        );
    }

    for (const bubble of layout.bubbles) {
      const fSize = bubble.fontSize || 4.5;
      text(
        bubble.question,
        bubble.labelX,
        bubble.y - fSize * 0.45,
        fSize,
        bubble.labelWidth || 11,
        true,
        fSize + 2.5,
      );
      for (const opt of bubble.options) circle(opt);
    }

    text(
      "Rellena los círculos. Conserva el QR y los cuatro marcadores. No fotocopiar.",
      footer.x,
      footer.y,
      footer.size,
      footer.width,
      false,
      8,
    );
  }

  for (let offset = 0; offset < items.length; offset += spec.perSheet) {
    doc.addPage({ size: [spec.sheetWidth, spec.sheetHeight], margin: 0 });
    for (let i = 0; i < spec.perSheet && items[offset + i]; i++) {
      doc
        .save()
        .translate(
          (i % spec.cols) * spec.width,
          Math.floor(i / spec.cols) * spec.height,
        );
      draw(items[offset + i]);
      doc.restore();
    }
    doc.save().strokeColor("#aaaaaa").lineWidth(0.3).dash(3, { space: 3 });
    for (let col = 1; col < spec.cols; col++)
      doc
        .moveTo(col * spec.width, 0)
        .lineTo(col * spec.width, spec.sheetHeight);
    for (let row = 1; row < spec.rows; row++)
      doc
        .moveTo(0, row * spec.height)
        .lineTo(spec.sheetWidth, row * spec.height);
    doc.stroke().restore();
  }

  doc.end();
  const bytes = await done;
  registerSheets(items, spec.pages);
  return bytes;
}

module.exports = { makeAdaptivePDF };
