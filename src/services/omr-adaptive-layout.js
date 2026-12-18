const { AppError } = require("../utils/errors");
const PDFDocument = require("pdfkit");

const metrics = new PDFDocument({ autoFirstPage: false });

// Sizes are PDF points (72 pt = 1 inch = 25.4 mm).
// Never shrink bubbles below radius 3 pt (6 pt diameter) or markers below 10 pt.
const A4 = [595.28, 841.89];

// Ordered from most cards per A4 sheet (least paper) to fewest.
const CANDIDATES = [
  { cols: 2, rows: 4, sheetWidth: A4[0], sheetHeight: A4[1] }, // 8/sheet: 105 x 74.2 mm
  { cols: 2, rows: 3, sheetWidth: A4[0], sheetHeight: A4[1] }, // 6/sheet: 105 x 99.0 mm
  { cols: 2, rows: 2, sheetWidth: A4[1], sheetHeight: A4[0] }, // 4/sheet: 148.5 x 105 mm
  { cols: 1, rows: 3, sheetWidth: A4[0], sheetHeight: A4[1] }, // 3/sheet: 210 x 99.0 mm
  { cols: 1, rows: 2, sheetWidth: A4[0], sheetHeight: A4[1] }, // 2/sheet: 210 x 148.5 mm (half A4)
  { cols: 1, rows: 1, sheetWidth: A4[1], sheetHeight: A4[0] }, // 1/sheet: 297 x 210 mm (full A4)
];

// Scale tiers from most comfortable/spacious down to minimum readable OMR geometry.
const TIERS = [
  {
    name: "large",
    bubbleRadius: 3.8,
    pitch: 11.5,
    rowHeight: 11.0,
    labelOffset: 16.0,
    minColWidth: 68,
    questionFontSize: 5.8,
    headingFontSize: 6.4,
    optionFontSize: 4.2,
    codeRadius: 3.8,
    codeDx: 18.0,
    codeDy: 10.5,
    codeFontSize: 5.0,
    areaFontSize: 5.2,
  },
  {
    name: "medium",
    bubbleRadius: 3.4,
    pitch: 10.0,
    rowHeight: 9.6,
    labelOffset: 14.5,
    minColWidth: 60,
    questionFontSize: 5.2,
    headingFontSize: 5.8,
    optionFontSize: 3.9,
    codeRadius: 3.5,
    codeDx: 16.5,
    codeDy: 9.2,
    codeFontSize: 4.7,
    areaFontSize: 4.9,
  },
  {
    name: "compact",
    bubbleRadius: 3.2,
    pitch: 8.8,
    rowHeight: 8.8,
    labelOffset: 13.0,
    minColWidth: 53,
    questionFontSize: 4.8,
    headingFontSize: 5.4,
    optionFontSize: 3.7,
    codeRadius: 3.2,
    codeDx: 15.2,
    codeDy: 8.3,
    codeFontSize: 4.5,
    areaFontSize: 4.7,
  },
  {
    name: "min",
    bubbleRadius: 3.0,
    pitch: 7.5,
    rowHeight: 8.0,
    labelOffset: 11.5,
    minColWidth: 45,
    questionFontSize: 4.5,
    headingFontSize: 5.2,
    optionFontSize: 3.5,
    codeRadius: 3.0,
    codeDx: 14.5,
    codeDy: 7.8,
    codeFontSize: 4.4,
    areaFontSize: 4.5,
  },
];

function buildHeaderAndMarkers(width, height) {
  const largeCard = width >= 500 && height >= 400;
  const compactHeight = height < 230;
  const markerSize = largeCard ? 12 : 10;
  const qrSize = largeCard ? 52 : 44;
  const topY = compactHeight ? 16 : 22;
  const logoW = largeCard ? 54 : compactHeight ? 42 : 48;
  const logoH = (logoW * 21) / 48;
  const textX = 22 + logoW + 6;
  const qrX = width - 25 - qrSize;
  const textW = qrX - textX - 6;
  if (textW < 60) return null;

  return {
    markers: [
      { id: 0, x: 16, y: 16, size: markerSize },
      { id: 1, x: width - 16, y: 16, size: markerSize },
      { id: 2, x: width - 16, y: height - 16, size: markerSize },
      { id: 3, x: 16, y: height - 16, size: markerSize },
    ],
    qr: { x: qrX, y: topY, size: qrSize },
    header: {
      logo: { x: 22, y: topY, width: logoW, height: logoH },
      title: {
        x: textX,
        y: topY - 1,
        width: textW,
        size: largeCard ? 8.0 : compactHeight ? 6.4 : 7.0,
        height: compactHeight ? 14 : 18,
      },
      subtitle: {
        x: textX,
        y: topY + (compactHeight ? 14 : 19),
        width: textW,
        size: largeCard ? 5.8 : compactHeight ? 4.6 : 5.0,
      },
      control: {
        x: textX,
        y: topY + (compactHeight ? 22 : 28),
        width: textW,
        size: largeCard ? 5.2 : compactHeight ? 4.2 : 4.5,
      },
      bottomY: Math.max(topY + qrSize, topY + (compactHeight ? 32 : 38)),
    },
    footer: {
      x: 28,
      y: height - 16,
      width: width - 56,
      size: largeCard ? 4.8 : 4.2,
    },
  };
}

function buildCodeColumns(baseX, codeY, tier) {
  const boxW = Math.min(13, tier.codeDx - 2);
  const boxH = tier.codeRadius >= 3.4 ? 11 : 9.5;
  const digitStartY = codeY + boxH + 5 + tier.codeRadius;
  const columns = Array.from({ length: 8 }, (_, column) => ({
    column,
    box: {
      x: baseX + column * tier.codeDx - boxW / 2,
      y: codeY,
      width: boxW,
      height: boxH,
    },
    options: Array.from({ length: 10 }, (_, digit) => ({
      option: String(digit),
      x: baseX + column * tier.codeDx,
      y: digitStartY + digit * tier.codeDy,
      radius: tier.codeRadius,
      fontSize: tier.codeFontSize,
      sample: "ring-v2",
    })),
  }));
  return {
    columns,
    // Reserve room for the digit printed beside each circle, outside its read zone.
    rightX: baseX + 7 * tier.codeDx + tier.codeRadius + tier.codeFontSize + 2,
    bottomY: digitStartY + 9 * tier.codeDy + tier.codeRadius,
  };
}

function buildAreas(definition, areaX, areaY, areaWidth, tier) {
  if (definition.areas.length === 1) {
    return {
      areas: [],
      rows: 0,
      defaultArea: definition.areas[0].code,
      bottomY: areaY + 10,
    };
  }
  const pitch = Math.max(
    tier.codeRadius * 2 + 16,
    ...definition.areas.map(
      (a) =>
        Math.ceil(
          metrics.font("Helvetica").fontSize(tier.areaFontSize).widthOfString(a.code),
        ) +
        tier.codeRadius * 2 +
        7,
    ),
  );
  const cols = Math.max(1, Math.floor(areaWidth / pitch));
  const rows = Math.ceil(definition.areas.length / cols);
  const rowGap = Math.max(14, tier.codeRadius * 2 + 10);
  const areas = definition.areas.map((a, i) => ({
    option: a.code,
    x: areaX + tier.codeRadius + (i % cols) * pitch,
    y: areaY + tier.codeRadius + Math.floor(i / cols) * rowGap,
    radius: tier.codeRadius,
    fontSize: tier.areaFontSize,
    labelWidth: pitch - tier.codeRadius * 2 - 4,
  }));
  return {
    areas,
    rows,
    defaultArea: null,
    bottomY: areaY + (rows - 1) * rowGap + tier.codeRadius * 2 + 4,
  };
}

function placeQuestions(definition, region, tier) {
  const general =
    definition.areas.length === 1 &&
    definition.areas[0].code === "GENERAL" &&
    definition.sections.length === 1 &&
    definition.sections[0].name === "General";
  const columns = Math.floor(region.width / tier.minColWidth);
  if (columns < 1) return null;
  const columnWidth = region.width / columns;
  metrics.font("Helvetica-Bold").fontSize(tier.headingFontSize);

  const headings = [];
  const bubbles = [];
  let col = 0;
  let y = region.startY;

  for (const section of definition.sections) {
    const remaining = [...section.questions];
    let continued = false;
    while (remaining.length) {
      const title = general ? "" : section.name + (continued ? " (cont.)" : "");
      const header = general
        ? 8
        : Math.ceil(
            metrics.heightOfString(title, {
              width: columnWidth - 4,
              lineGap: 0,
            }),
          ) + 6;
      let capacity = Math.floor((region.endY - y - header) / tier.rowHeight);
      if (
        capacity < 1 ||
        (capacity < 3 && remaining.length > capacity && y !== region.startY)
      ) {
        if (++col >= columns) return null;
        y = region.startY;
        capacity = Math.floor((region.endY - y - header) / tier.rowHeight);
        if (capacity < 1) return null;
      }
      const x = region.x + col * columnWidth;
      const answerX = x + tier.labelOffset;
      headings.push({
        name: title,
        labelOnly: general,
        x,
        y,
        width: columnWidth - 3,
        height: header,
        answerX,
        pitch: tier.pitch,
        fontSize: tier.headingFontSize,
        optionFontSize: tier.optionFontSize,
      });
      y += header;
      for (const question of remaining.splice(0, capacity)) {
        const cy = y + tier.rowHeight / 2;
        bubbles.push({
          question,
          labelX: x,
          labelWidth: tier.labelOffset - tier.bubbleRadius - 0.5,
          y: cy,
          fontSize: tier.questionFontSize,
          options: [..."ABCDE"].map((option, i) => ({
            option,
            x: answerX + i * tier.pitch,
            y: cy,
            radius: tier.bubbleRadius,
          })),
        });
        y += tier.rowHeight;
      }
      if (remaining.length) {
        continued = true;
        if (++col >= columns) return null;
        y = region.startY;
      }
    }
  }
  return { headings, bubbles };
}

function fitTop(definition, spec, tier) {
  const width = spec.sheetWidth / spec.cols;
  const height = spec.sheetHeight / spec.rows;
  const chrome = buildHeaderAndMarkers(width, height);
  if (!chrome) return null;

  const codeLabelY = 58;
  const code = buildCodeColumns(28, codeLabelY + 9, tier);
  const fieldsX = Math.max(147, Math.ceil(code.rightX) + 10);
  const fieldsW = width - 23 - fieldsX;
  if (fieldsW < 60) return null;

  const fieldGap = height >= 360 ? 24 : 21;
  const fields = [
    { label: "APELLIDOS", x: fieldsX, y: codeLabelY + 12, lineY: codeLabelY + 26, width: fieldsW },
    { label: "NOMBRES", x: fieldsX, y: codeLabelY + 12 + fieldGap, lineY: codeLabelY + 26 + fieldGap, width: fieldsW },
  ];
  const areaLabelY = codeLabelY + 12 + fieldGap * 2;
  const general =
    definition.areas.length === 1 && definition.areas[0].code === "GENERAL";
  const areaResult = general
    ? { areas: [], rows: 0, defaultArea: "GENERAL", bottomY: areaLabelY }
    : buildAreas(definition, fieldsX + 4, areaLabelY + 11, fieldsW - 4, tier);
  const idBottom = Math.max(code.bottomY, areaResult.bottomY);
  const startY = idBottom + 7;
  const endY = height - 22;
  if (endY - startY < tier.rowHeight + 14) return null;

  const placed = placeQuestions(
    definition,
    { x: 22, width: width - 40, startY, endY },
    tier,
  );
  if (!placed) return null;

  return {
    ...spec,
    width,
    height,
    perSheet: spec.cols * spec.rows,
    sides: 1,
    version: 6,
    format: "auto",
    tier: tier.name,
    arrangement: "top",
    pages: [
      {
        version: 6,
        page: 1,
        format: "auto",
        width,
        height,
        markers: chrome.markers,
        qr: chrome.qr,
        header: chrome.header,
        footer: chrome.footer,
        identification: {
          codeLabel: {
            text: "CÓDIGO DEL ESTUDIANTE (8 dígitos)",
            x: 22,
            y: codeLabelY,
            width: Math.max(120, code.rightX - 22),
            size: tier.areaFontSize,
          },
          columns: code.columns,
          fields,
          areaLabel: {
            text: general ? "" : "ÁREA",
            x: fieldsX,
            y: areaLabelY,
            width: fieldsW,
            size: tier.areaFontSize,
          },
          areas: areaResult.areas,
          defaultArea: areaResult.defaultArea,
          singleAreaText:
            definition.areas.length === 1 && !general
              ? {
                  text: definition.areas[0].name,
                  x: fieldsX,
                  y: areaLabelY + 10,
                  width: fieldsW,
                  size: tier.areaFontSize,
                }
              : null,
        },
        bubbles: placed.bubbles,
        headings: placed.headings,
      },
    ],
  };
}

function fitLeft(definition, spec, tier) {
  const width = spec.sheetWidth / spec.cols;
  const height = spec.sheetHeight / spec.rows;
  const chrome = buildHeaderAndMarkers(width, height);
  if (!chrome) return null;

  const compactHeight = height < 230;
  const codeLabelY = compactHeight ? 50 : chrome.header.bottomY + 2;
  const code = buildCodeColumns(28, codeLabelY + 8, tier);
  const panelW = Math.max(118, Math.ceil(code.rightX) - 22);
  let cursorY = code.bottomY + (compactHeight ? 4 : 8);

  const fields = [];
  if (compactHeight) {
    fields.push({
      label: "APELLIDOS Y NOMBRES",
      x: 22,
      y: cursorY,
      lineY: cursorY + 12,
      width: panelW,
    });
    cursorY += 16;
  } else {
    fields.push({
      label: "APELLIDOS",
      x: 22,
      y: cursorY,
      lineY: cursorY + 14,
      width: panelW,
    });
    cursorY += 20;
    fields.push({
      label: "NOMBRES",
      x: 22,
      y: cursorY,
      lineY: cursorY + 14,
      width: panelW,
    });
    cursorY += 20;
  }

  const areaLabelY = cursorY;
  const general =
    definition.areas.length === 1 && definition.areas[0].code === "GENERAL";
  const areaResult = general
    ? { areas: [], rows: 0, defaultArea: "GENERAL", bottomY: areaLabelY }
    : buildAreas(
        definition,
        24,
        areaLabelY + 9,
        panelW - 4,
        tier,
      );
  if (areaResult.bottomY > height - 20) return null;

  const qX = Math.ceil(code.rightX) + 8;
  const qWidth = width - 18 - qX;
  const qStartY = chrome.qr.y + chrome.qr.size + 4;
  const qEndY = height - 22;
  if (qWidth < tier.minColWidth || qEndY - qStartY < tier.rowHeight + 14) {
    return null;
  }

  const placed = placeQuestions(
    definition,
    { x: qX, width: qWidth, startY: qStartY, endY: qEndY },
    tier,
  );
  if (!placed) return null;

  return {
    ...spec,
    width,
    height,
    perSheet: spec.cols * spec.rows,
    sides: 1,
    version: 6,
    format: "auto",
    tier: tier.name,
    arrangement: "left",
    pages: [
      {
        version: 6,
        page: 1,
        format: "auto",
        width,
        height,
        markers: chrome.markers,
        qr: chrome.qr,
        header: chrome.header,
        footer: chrome.footer,
        identification: {
          codeLabel: {
            text: compactHeight
              ? "CÓDIGO (8 dígitos)"
              : "CÓDIGO DEL ESTUDIANTE (8 dígitos)",
            x: 22,
            y: codeLabelY,
            width: panelW,
            size: tier.areaFontSize,
          },
          columns: code.columns,
          fields,
          areaLabel: {
            text: general ? "" : "ÁREA",
            x: 22,
            y: areaLabelY,
            width: panelW,
            size: tier.areaFontSize,
          },
          areas: areaResult.areas,
          defaultArea: areaResult.defaultArea,
          singleAreaText:
            definition.areas.length === 1 && !general
              ? {
                  text: definition.areas[0].name,
                  x: 22,
                  y: areaLabelY + 9,
                  width: panelW,
                  size: tier.areaFontSize,
                }
              : null,
        },
        bubbles: placed.bubbles,
        headings: placed.headings,
      },
    ],
  };
}

function fitGridWithTier(definition, spec, tier) {
  // Prefer side-by-side ("left") on wide cards, and try "top" as well.
  const strategies =
    spec.cols === 2 && spec.rows === 3
      ? [fitTop, fitLeft]
      : [fitLeft, fitTop];
  for (const strategy of strategies) {
    const result = strategy(definition, spec, tier);
    if (result) return result;
  }
  return null;
}

function adaptiveLayout(definition) {
  if (
    !definition ||
    !Number.isInteger(definition.totalQuestions) ||
    definition.totalQuestions < 1 ||
    definition.totalQuestions > 200
  )
    throw new AppError("El examen debe tener entre 1 y 200 preguntas.");

  const minTier = TIERS[TIERS.length - 1];
  for (const spec of CANDIDATES) {
    // First confirm the exam fits in this card size at minimum readable sizes.
    if (!fitGridWithTier(definition, spec, minTier)) continue;
    // Then upgrade to the most comfortable tier that still fits on this card.
    for (const tier of TIERS) {
      const upgraded = fitGridWithTier(definition, spec, tier);
      if (upgraded) return upgraded;
    }
  }

  throw new AppError(
    "Los encabezados de cursos no caben. Acorta sus nombres antes de imprimir.",
  );
}

module.exports = { adaptiveLayout };
