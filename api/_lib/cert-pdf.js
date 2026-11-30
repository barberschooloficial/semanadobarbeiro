// Gerador de Certificado em PDF (A4 paisagem) — layout Barber School adaptado para a Semana do Barbeiro
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const FONTS_DIR = path.join(__dirname, 'fonts');
const IMG_DIR = path.join(__dirname, '..', '..', 'assets', 'img');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function cargaHoraria(aulas = []) {
  const min = aulas.reduce((s, a) => s + (Number(a.duracao_min) || 0), 0);
  if (!min) return '10 aulas completas';
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m} minutos`;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h} ${h === 1 ? 'hora' : 'horas'}`;
}

function periodoTexto(turmaInicio) {
  if (!turmaInicio) return 'na Barber School';
  const ini = new Date(`${String(turmaInicio).slice(0, 10)}T12:00:00-03:00`);
  if (isNaN(ini)) return 'na Barber School';
  const fim = new Date(ini.getTime() + 4 * 864e5);
  const d2 = (d) => String(d.getUTCDate()).padStart(2, '0');
  return ini.getUTCMonth() === fim.getUTCMonth()
    ? `de ${d2(ini)} a ${d2(fim)} de ${MESES[fim.getUTCMonth()]} de ${fim.getUTCFullYear()}`
    : `de ${d2(ini)} de ${MESES[ini.getUTCMonth()]} a ${d2(fim)} de ${MESES[fim.getUTCMonth()]} de ${fim.getUTCFullYear()}`;
}

function gerarCertificadoPdf({ nome, turmaInicio, aulas = [], emitidoEm = new Date() }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `Certificado - ${nome}`, Author: 'Barber School' } });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;   // 841.89
    const H = doc.page.height;  // 595.28

    const anton = path.join(FONTS_DIR, 'Anton-Regular.ttf');
    const kaushan = path.join(FONTS_DIR, 'KaushanScript-Regular.ttf');
    const temAnton = fs.existsSync(anton);
    const temKaushan = fs.existsSync(kaushan);
    if (temAnton) doc.registerFont('Anton', anton);
    if (temKaushan) doc.registerFont('Kaushan', kaushan);

    // 1. Fundo papel creme + foto da bancada suavizada
    doc.rect(0, 0, W, H).fill('#f6f1e7');
    const bancada = path.join(IMG_DIR, 'bancada.jpg');
    if (fs.existsSync(bancada)) {
      doc.save();
      doc.opacity(0.16);
      doc.image(bancada, 0, 0, { width: W, height: H });
      doc.restore();
      doc.save();
      doc.opacity(0.68);
      doc.rect(0, 0, W, H).fill('#f7f2e9');
      doc.restore();
    }

    // 2. Ondas superiores e inferiores (preto + gradiente cobre/bronze Barber School)
    const gradTopo = doc.linearGradient(0, 0, W, 0);
    gradTopo.stop(0, '#784421').stop(0.35, '#cf8f5b').stop(0.65, '#e8be94').stop(1, '#844e29');

    doc.save();
    doc.moveTo(0, 0).lineTo(W, 0).lineTo(W, 82)
      .bezierCurveTo(W * 0.68, 128, W * 0.34, 18, 0, 102)
      .closePath().fill(gradTopo);
    doc.moveTo(0, 0).lineTo(W, 0).lineTo(W, 56)
      .bezierCurveTo(W * 0.66, 104, W * 0.32, 4, 0, 74)
      .closePath().fill('#14110e');
    doc.restore();

    const gradBase = doc.linearGradient(0, H, W, H);
    gradBase.stop(0, '#844e29').stop(0.38, '#e8be94').stop(0.7, '#cf8f5b').stop(1, '#784421');

    doc.save();
    doc.moveTo(0, H).lineTo(W, H).lineTo(W, H - 94)
      .bezierCurveTo(W * 0.68, H - 22, W * 0.32, H - 126, 0, H - 72)
      .closePath().fill(gradBase);
    doc.moveTo(0, H).lineTo(W, H).lineTo(W, H - 64)
      .bezierCurveTo(W * 0.66, H + 4, W * 0.32, H - 102, 0, H - 46)
      .closePath().fill('#14110e');
    doc.restore();

    // 3. Logo Barber School no canto superior esquerdo
    const logo = path.join(IMG_DIR, 'logo.png');
    if (fs.existsSync(logo)) {
      doc.save();
      doc.circle(88, 76, 48).fill('#ffffff');
      doc.image(logo, 43, 31, { width: 90, height: 90 });
      doc.restore();
    }

    // 4. Cabeçalho e Título
    doc.fillColor('#8a6730').font('Helvetica-Bold').fontSize(10.5)
      .text('BARBER SCHOOL  ·  SEMANA DO BARBEIRO', 0, 96, { width: W, align: 'center', characterSpacing: 2.6 });

    doc.fillColor('#15120e').font(temAnton ? 'Anton' : 'Helvetica-Bold').fontSize(41)
      .text('CERTIFICADO DE PARTICIPAÇÃO', 0, 118, { width: W, align: 'center', characterSpacing: 1 });

    // Linha ornamental abaixo do título
    doc.save().strokeColor('#b8874b').lineWidth(1.5)
      .moveTo(W / 2 - 110, 174).lineTo(W / 2 + 110, 174).stroke().restore();

    // 5. Corpo principal
    doc.fillColor('#3b342b').font('Helvetica').fontSize(15)
      .text('Certificamos por meio deste que', 70, 196, { width: W - 140, align: 'center' });

    const nomeStr = String(nome || 'Aluno Barber School').trim();
    const tamNome = nomeStr.length > 34 ? 30 : nomeStr.length > 24 ? 35 : 42;
    doc.fillColor('#15120e').font(temKaushan ? 'Kaushan' : 'Helvetica-Bold').fontSize(tamNome)
      .text(nomeStr, 60, 224, { width: W - 120, align: 'center' });

    const subLineY = 286;
    doc.save().strokeColor('#c7b89c').lineWidth(1)
      .moveTo(W / 2 - 190, subLineY).lineTo(W / 2 + 190, subLineY).stroke().restore();

    const periodo = periodoTexto(turmaInicio);
    const qtd = aulas.length || 10;
    const carga = cargaHoraria(aulas);
    doc.fillColor('#2b241c').font('Helvetica').fontSize(14.5)
      .text(
        `participou da Semana do Barbeiro, realizada ${periodo}, concluindo as ${qtd} aulas do evento online da Barber School com carga horária total de ${carga}.`,
        115, 304, { width: W - 230, align: 'center', lineGap: 4 }
      );

    // Resumo das aulas
    if (aulas.length) {
      const lista = aulas.map(a => `${a.ordem}. ${a.titulo}`).join('  ·  ');
      doc.fillColor('#6f6556').font('Helvetica').fontSize(8.8)
        .text(lista, 95, 366, { width: W - 190, align: 'center', lineGap: 2 });
    }

    // 6. Assinaturas (Cris Aita · Selo/Data · Luciano Leal)
    const ySig = 426;
    const yLine = 462;

    // Cris Aita
    doc.fillColor('#15120e').font(temKaushan ? 'Kaushan' : 'Helvetica-Oblique').fontSize(20)
      .text('Cris Aita', 120, ySig, { width: 190, align: 'center' });
    doc.save().strokeColor('#15120e').lineWidth(1.2)
      .moveTo(135, yLine).lineTo(295, yLine).stroke().restore();
    doc.fillColor('#15120e').font('Helvetica-Bold').fontSize(10.5)
      .text('Cris Aita', 120, yLine + 6, { width: 190, align: 'center' });
    doc.fillColor('#6f6556').font('Helvetica').fontSize(8.8)
      .text('Fundador da Barber School', 120, yLine + 20, { width: 190, align: 'center' });

    // Centro: data de emissão
    const dataStr = new Date(emitidoEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    if (fs.existsSync(logo)) {
      doc.save().opacity(0.85).image(logo, W / 2 - 20, ySig - 6, { width: 40, height: 40 }).restore();
    }
    doc.fillColor('#6f6556').font('Helvetica').fontSize(8.5)
      .text(`Emitido em ${dataStr}`, W / 2 - 80, yLine + 12, { width: 160, align: 'center' });

    // Luciano Leal
    doc.fillColor('#15120e').font(temKaushan ? 'Kaushan' : 'Helvetica-Oblique').fontSize(20)
      .text('Luciano Leal', W - 310, ySig, { width: 190, align: 'center' });
    doc.save().strokeColor('#15120e').lineWidth(1.2)
      .moveTo(W - 295, yLine).lineTo(W - 135, yLine).stroke().restore();
    doc.fillColor('#15120e').font('Helvetica-Bold').fontSize(10.5)
      .text('Luciano Leal', W - 310, yLine + 6, { width: 190, align: 'center' });
    doc.fillColor('#6f6556').font('Helvetica').fontSize(8.8)
      .text('Diretor · Barber School', W - 310, yLine + 20, { width: 190, align: 'center' });

    doc.end();
  });
}

module.exports = { gerarCertificadoPdf, cargaHoraria, periodoTexto };
