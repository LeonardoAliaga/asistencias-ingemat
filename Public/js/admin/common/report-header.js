let cachedLogo;
export async function drawReportHeader(ctx, title) {
  if (!cachedLogo) {
    const logo = new Image();
    logo.src = "/img/logo-examen.png";
    cachedLogo = logo.decode().then(() => logo).catch(error => { cachedLogo = null; throw error; });
  }
  const logo = await cachedLogo;
  const width = ctx.canvas.width;
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, 84);
  ctx.drawImage(logo, 40, 10, 140, 140 * logo.naturalHeight / logo.naturalWidth);
  ctx.fillStyle = "#102c50";
  ctx.fillRect(203, 0, width - 203, 82);
  ctx.fillStyle = "#ce323b";
  ctx.fillRect(203, 0, 6, 82);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 29px Arial, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(title, 238, 41, width - 275);
  ctx.restore();
}
