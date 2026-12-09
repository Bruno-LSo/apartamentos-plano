// app.js (repositório imoveis-brasilia-scraper, pasta web)
// Script da página: login, carga dos anúncios, filtros, comparação de preço, marcações e mapa.
// Todo texto vindo do banco entra na tela por textContent (nunca innerHTML) e todo link é conferido.
'use strict';

const CFG = {
  url: 'https://jhfqcuabjbcxxftuqnpi.supabase.co',
  chave: 'sb_publishable_dMmZhOFIXPisrk3ZR1Oe8Q_8keefwSW',   // chave pública; o acesso depende do login e das regras do banco
  dominio: 'imoveis.arquivologia.local',
  porPagina: 60,
};
const HOSTS_LINK = ['www.wimoveis.com.br', 'www.dfimoveis.com.br'];
const HOSTS_FOTO = ['imgbr.imovelwebcdn.com', 'img.dfimoveis.com.br'];
const PADRAO = { tipo: 'Aluguel', regiao: '', quadra: '', precoMax: '', quartos: '', areaMin: '', vagas: '',
  mostrar: 'todos', ordem: 'novos', busca: '', site: '', lanc: '1', agrupar: '1' };

const $ = (s, el = document) => el.querySelector(s);
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const dataHora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const dataCurta = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

let sb;
const E = { eu: null, perfis: new Map(), anuncios: [], porId: new Map(), marcas: new Map(), medianas: new Map(),
  inicioBase: null, filtros: { ...PADRAO }, visiveis: [], mostrados: 0, visao: 'lista', mapa: null, camada: null };

// ---------------------------------------------------------------- utilidades

function el(tag, attrs = {}, ...filhos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) n.append(f instanceof Node ? f : String(f));
  return n;
}
function linkSeguro(u, hosts) {
  try { const x = new URL(u); return x.protocol === 'https:' && hosts.includes(x.hostname) ? x.href : null; } catch { return null; }
}
function icone(nome) {
  const caminhos = {
    coracao: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
    visitar: 'M8 3v3M16 3v3M4 9h16M5 6h14v14H5zM9 14l2 2 4-4',
    descartar: 'M6 6l12 12M18 6L6 18',
    sair: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  };
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  if (nome === 'coracao') s.classList.add('coracao');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', caminhos[nome]);
  s.append(p); return s;
}
let avisoTimer;
function avisar(t) {
  const a = $('#aviso'); a.textContent = t; a.classList.add('visivel');
  clearTimeout(avisoTimer); avisoTimer = setTimeout(() => a.classList.remove('visivel'), 3500);
}
const mediana = (v) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const inteiro = (t) => { const n = parseInt(String(t || '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : null; };
const diasDesde = (d) => (Date.now() - new Date(d).getTime()) / 864e5;

// ---------------------------------------------------------------- login

async function entrar(ev) {
  ev.preventDefault();
  const botao = $('#form-login button'); const erro = $('#login-erro');
  const usuario = $('#login-usuario').value.trim().toLowerCase(); const senha = $('#login-senha').value;
  erro.hidden = true;
  if (!/^[a-z0-9]+$/.test(usuario) || !senha) { erro.textContent = 'Informe o usuário e a senha.'; erro.hidden = false; return; }
  botao.disabled = true; botao.textContent = 'Entrando…';
  const { error } = await sb.auth.signInWithPassword({ email: `${usuario}@${CFG.dominio}`, password: senha });
  botao.disabled = false; botao.textContent = 'Entrar';
  if (error) { erro.textContent = 'Usuário ou senha incorretos.'; erro.hidden = false; $('#login-senha').select(); return; }
  $('#login-senha').value = '';
  await iniciar();
}

async function sair() {
  await sb.auth.signOut();
  location.hash = ''; location.reload();
}

// ---------------------------------------------------------------- carga

async function lerTudo(consulta) {
  const lote = 1000; let de = 0; const out = [];
  for (;;) {
    const { data, error } = await consulta().range(de, de + lote - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < lote) return out;
    de += lote;
  }
}

async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { $('#login').hidden = false; $('#app').hidden = true; $('#usuario').hidden = true; $('#login-usuario').focus(); return; }
  E.eu = session.user.id;
  $('#login').hidden = true; $('#app').hidden = false; $('#usuario').hidden = false;
  lerFiltrosDaUrl();
  esqueleto();
  try {
    await carregar();
  } catch (e) {
    console.error(e);
    if (String(e.message || e).match(/JWT|permission|401|403/i)) { avisar('Sessão expirada. Entre de novo.'); await sb.auth.signOut(); return iniciar(); }
    $('#lista').replaceChildren(); $('#vazio').hidden = false;
    $('#vazio').textContent = 'Não consegui carregar os anúncios. Verifique a conexão e clique em Recarregar.';
  }
}

function esqueleto() {
  $('#lista').replaceChildren(...Array.from({ length: 6 }, () => el('li', { class: 'esqueleto', 'aria-hidden': 'true' })));
}

async function carregar() {
  const [anuncios, marcas, perfis, execs] = await Promise.all([
    lerTudo(() => sb.from('v_painel').select('*').order('id')),
    lerTudo(() => sb.from('marcacoes').select('anuncio_id,usuario,status,nota,atualizado_em').order('anuncio_id')),
    sb.from('perfis').select('id,nome,login').then((r) => { if (r.error) throw r.error; return r.data; }),
    sb.from('execucoes').select('site,inicio,fim,status').order('id', { ascending: false }).limit(10)
      .then((r) => { if (r.error) throw r.error; return r.data; }),
  ]);
  if (!perfis.some((p) => p.id === E.eu)) {
    avisar('Este usuário não tem acesso ao painel de imóveis.'); await sb.auth.signOut(); return iniciar();
  }
  E.perfis = new Map(perfis.map((p) => [p.id, p]));
  $('#nome-usuario').textContent = E.perfis.get(E.eu).nome;
  E.anuncios = anuncios;
  E.porId = new Map(anuncios.map((a) => [a.id, a]));
  E.marcas = new Map();
  for (const m of marcas) {
    if (!E.marcas.has(m.anuncio_id)) E.marcas.set(m.anuncio_id, new Map());
    E.marcas.get(m.anuncio_id).set(m.usuario, m);
  }
  E.inicioBase = anuncios.reduce((min, a) => (!min || a.primeiro_visto < min ? a.primeiro_visto : min), null);
  calcularMedianas();
  mostrarStatus(execs);
  montarQuadras();
  aplicarFiltrosNoForm();
  renderizar();
}

function mostrarStatus(execs) {
  const st = $('#status');
  const boas = execs.filter((e) => e.fim && (e.status === 'ok' || e.status === 'parcial'));
  const ativos = E.anuncios.filter((a) => a.ativo).length;
  if (!boas.length) { st.textContent = `${num.format(ativos)} anúncios ativos. Primeira atualização ainda em andamento.`; return; }
  const ultima = boas.reduce((m, e) => (e.fim > m ? e.fim : m), boas[0].fim);
  const horas = (Date.now() - new Date(ultima).getTime()) / 36e5;
  st.textContent = `${num.format(ativos)} anúncios ativos · atualizado em ${dataHora.format(new Date(ultima))}`;
  st.classList.toggle('atrasado', horas > 14);
  if (horas > 14) st.textContent += ' · atualização atrasada';
}

// mediana do R$/m² por tipo + quadra (mínimo 4 anúncios) e por tipo + região
function calcularMedianas() {
  const grupos = new Map();
  for (const a of E.anuncios) {
    if (!a.ativo || !a.preco_m2 || a.lancamento) continue;
    for (const k of [`${a.tipo}|q|${a.quadra}`, `${a.tipo}|r|${a.regiao}`]) {
      if (k.endsWith('|null')) continue;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(Number(a.preco_m2));
    }
  }
  E.medianas = new Map([...grupos].map(([k, v]) => [k, { m: mediana(v), n: v.length }]));
}

function comparacao(a) {
  if (!a.preco_m2) return null;
  let ref = /\d/.test(a.quadra || '') ? E.medianas.get(`${a.tipo}|q|${a.quadra}`) : null;
  let nome = a.quadra;
  if (!ref || ref.n < 4) { ref = E.medianas.get(`${a.tipo}|r|${a.regiao}`); nome = a.regiao; }
  if (!ref || !ref.m) return null;
  return { dif: Number(a.preco_m2) / ref.m - 1, nome, n: ref.n, ref: ref.m };
}

// ---------------------------------------------------------------- filtros

function lerFiltrosDaUrl() {
  const p = new URLSearchParams(location.hash.slice(1));
  E.filtros = { ...PADRAO };
  for (const k of Object.keys(PADRAO)) if (p.has(k)) E.filtros[k] = p.get(k);
}
function gravarFiltrosNaUrl() {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(E.filtros)) if (v !== PADRAO[k]) p.set(k, v);
  const h = p.toString();
  history.replaceState(null, '', h ? `#${h}` : location.pathname);
}
function aplicarFiltrosNoForm() {
  const f = $('#filtros');
  for (const [k, v] of Object.entries(E.filtros)) {
    const campos = f.elements[k];
    if (!campos) continue;
    if (campos instanceof RadioNodeList) { for (const r of campos) r.checked = r.value === v; }
    else if (campos.type === 'checkbox') campos.checked = v === '1';
    else campos.value = v;
  }
}
function lerFiltrosDoForm() {
  const f = $('#filtros');
  for (const k of Object.keys(PADRAO)) {
    const c = f.elements[k];
    if (!c) continue;
    E.filtros[k] = c instanceof RadioNodeList ? c.value : c.type === 'checkbox' ? (c.checked ? '1' : '0') : c.value.trim();
  }
}

function montarQuadras() {
  const sel = $('#f-quadra'); const atual = E.filtros.quadra;
  const cont = new Map();
  for (const a of E.anuncios) {
    if (!a.ativo || a.tipo !== E.filtros.tipo) continue;
    if (E.filtros.regiao && a.regiao !== E.filtros.regiao) continue;
    const q = a.quadra || 'Sem quadra informada';
    cont.set(q, (cont.get(q) || 0) + 1);
  }
  const ordem = [...cont.keys()].sort((x, y) => (x === 'Sem quadra informada') - (y === 'Sem quadra informada') || x.localeCompare(y, 'pt-BR', { numeric: true }));
  sel.replaceChildren(el('option', { value: '' }, 'Todas'), ...ordem.map((q) => el('option', { value: q }, `${q} (${cont.get(q)})`)));
  sel.value = cont.has(atual) ? atual : '';
  E.filtros.quadra = sel.value;
}

function minhaMarca(id) { return E.marcas.get(id)?.get(E.eu) || null; }
function algumStatus(id, st) { const m = E.marcas.get(id); return !!m && [...m.values()].some((x) => x.status === st); }

function filtrar() {
  const f = E.filtros;
  const precoMax = inteiro(f.precoMax); const areaMin = inteiro(f.areaMin);
  const quartos = inteiro(f.quartos); const vagas = inteiro(f.vagas);
  const busca = f.busca.toLowerCase();
  const desdeNovo = E.inicioBase ? new Date(new Date(E.inicioBase).getTime() + 12 * 36e5) : null;
  let lista = E.anuncios.filter((a) => {
    if (a.tipo !== f.tipo) return false;
    if (f.mostrar === 'saiu') { if (a.ativo || !E.marcas.has(a.id)) return false; }
    else if (!a.ativo) return false;
    if (f.regiao && a.regiao !== f.regiao) return false;
    if (f.quadra && (a.quadra || 'Sem quadra informada') !== f.quadra) return false;
    if (f.site && a.site !== f.site) return false;
    if (f.lanc !== '1' && a.lancamento) return false;
    if (precoMax && !(a.preco && a.preco <= precoMax)) return false;
    if (areaMin && !(a.area_m2 && a.area_m2 >= areaMin)) return false;
    if (quartos && !(a.quartos >= quartos)) return false;
    if (vagas && !(a.vagas >= vagas)) return false;
    if (busca && !`${a.endereco || ''} ${a.titulo || ''} ${a.quadra || ''}`.toLowerCase().includes(busca)) return false;
    const st = minhaMarca(a.id)?.status;
    switch (f.mostrar) {
      case 'todos': return st !== 'descartado';
      case 'novos': return st !== 'descartado' && diasDesde(a.primeiro_visto) <= 3 && (!desdeNovo || new Date(a.primeiro_visto) > desdeNovo);
      case 'baixou': return st !== 'descartado' && a.preco_anterior && a.preco < a.preco_anterior;
      case 'favorito': return algumStatus(a.id, 'favorito');
      case 'visitar': return algumStatus(a.id, 'visitar');
      case 'descartado': return st === 'descartado';
      default: return true;
    }
  });
  const custo = (a) => (a.preco || Infinity) + (a.tipo === 'Aluguel' ? Number(a.condominio || 0) + Number(a.iptu || 0) / 12 : 0);
  const ordens = {
    novos: (a, b) => (b.primeiro_visto > a.primeiro_visto) - (b.primeiro_visto < a.primeiro_visto),
    preco: (a, b) => (a.preco || Infinity) - (b.preco || Infinity),
    total: (a, b) => custo(a) - custo(b),
    m2: (a, b) => (a.preco_m2 || Infinity) - (b.preco_m2 || Infinity),
    area: (a, b) => (b.area_m2 || 0) - (a.area_m2 || 0),
    oportunidade: (a, b) => (comparacao(a)?.dif ?? Infinity) - (comparacao(b)?.dif ?? Infinity),
  };
  lista.sort(ordens[f.ordem] || ordens.novos);

  // repetidos: mesmo tipo, quadra com número, área, quartos e preço praticamente iguais
  if (f.agrupar === '1') {
    const vistos = new Map(); const out = [];
    for (const a of lista) {
      const ok = /\d/.test(a.quadra || '') && a.area_m2 && a.quartos != null && a.preco;
      const chave = ok ? `${a.tipo}|${a.quadra}|${Math.round(a.area_m2)}|${a.quartos}|${Math.round(a.preco / (a.tipo === 'Venda' ? 5000 : 100))}` : null;
      if (chave && vistos.has(chave)) { vistos.get(chave).repetidos.push(a); continue; }
      const item = { a, repetidos: [] };
      if (chave) vistos.set(chave, item);
      out.push(item);
    }
    return out;
  }
  return lista.map((a) => ({ a, repetidos: [] }));
}

function renderizar() {
  E.visiveis = filtrar();
  E.mostrados = 0;
  $('#lista').replaceChildren();
  resumir();
  const total = E.visiveis.length;
  $('#contagem').textContent = total === 1 ? '1 apartamento' : `${num.format(total)} apartamentos`;
  $('#vazio').hidden = total > 0;
  if (E.visao === 'lista') maisCards(); else desenharMapa();
  gravarFiltrosNaUrl();
}

function resumir() {
  const itens = E.visiveis.map((x) => x.a);
  const precos = itens.map((a) => Number(a.preco)).filter(Boolean);
  const m2 = itens.map((a) => Number(a.preco_m2)).filter(Boolean);
  const cond = itens.map((a) => Number(a.condominio)).filter(Boolean);
  const hoje = itens.filter((a) => diasDesde(a.primeiro_visto) <= 1 && E.inicioBase && diasDesde(E.inicioBase) > 1).length;
  const bloco = (rotulo, valor, extra) => el('div', {}, el('dt', {}, rotulo), el('dd', {}, valor, extra ? el('small', {}, ` ${extra}`) : null));
  const r = el('dl', { style: 'display:contents' },
    bloco('Apartamentos', num.format(itens.length)),
    bloco(E.filtros.tipo === 'Aluguel' ? 'Aluguel mediano' : 'Preço mediano', precos.length ? brl.format(mediana(precos)) : 'sem dado'),
    bloco('R$ por m² mediano', m2.length ? brl.format(mediana(m2)) : 'sem dado'),
    bloco('Condomínio mediano', cond.length ? brl.format(mediana(cond)) : 'sem dado'),
    bloco('Novos nas últimas 24 h', num.format(hoje)));
  $('#resumo').replaceChildren(r);
}

function maisCards() {
  const fim = Math.min(E.mostrados + CFG.porPagina, E.visiveis.length);
  const frag = document.createDocumentFragment();
  for (let i = E.mostrados; i < fim; i++) frag.append(card(E.visiveis[i]));
  $('#lista').append(frag);
  E.mostrados = fim;
  const resta = E.visiveis.length - fim;
  $('#mais').hidden = resta <= 0;
  $('#mais').textContent = `Mostrar mais ${num.format(Math.min(resta, CFG.porPagina))} de ${num.format(resta)}`;
}

// ---------------------------------------------------------------- card

function textoPreco(a) {
  if (!a.preco) return el('div', { class: 'preco' }, 'Preço sob consulta');
  const extra = a.tipo === 'Aluguel' && a.condominio ? `+ ${brl.format(a.condominio)} de condomínio` : a.tipo === 'Venda' && a.condominio ? `condomínio ${brl.format(a.condominio)}` : null;
  return el('div', { class: 'preco' }, brl.format(a.preco), a.tipo === 'Aluguel' ? el('small', {}, '/mês') : null,
    extra ? el('small', {}, ` ${extra}`) : null);
}
function ficha(a) {
  const p = [];
  if (a.area_m2) p.push(`${num.format(a.area_m2)} m²`);
  if (a.quartos != null) p.push(`${a.quartos} ${a.quartos === 1 ? 'quarto' : 'quartos'}`);
  if (a.suites) p.push(`${a.suites} ${a.suites === 1 ? 'suíte' : 'suítes'}`);
  if (a.vagas != null) p.push(a.vagas ? `${a.vagas} ${a.vagas === 1 ? 'vaga' : 'vagas'}` : 'sem vaga');
  if (a.andar) p.push(`andar ${a.andar}`);
  if (a.preco_m2) p.push(`${brl.format(a.preco_m2)}/m²`);
  return p.join(' · ');
}
function selos(a) {
  const s = [];
  const desdeNovo = E.inicioBase ? new Date(E.inicioBase).getTime() + 12 * 36e5 : 0;
  if (a.ativo && diasDesde(a.primeiro_visto) <= 3 && new Date(a.primeiro_visto).getTime() > desdeNovo) s.push(el('span', { class: 'selo novo' }, 'Novo'));
  if (a.preco_anterior && a.preco && a.preco < a.preco_anterior) s.push(el('span', { class: 'selo baixou' }, `Baixou ${brl.format(a.preco_anterior - a.preco)}`));
  if (!a.ativo) s.push(el('span', { class: 'selo saiu' }, 'Saiu do site'));
  if (a.lancamento) s.push(el('span', { class: 'selo' }, 'Lançamento'));
  s.push(el('span', { class: 'selo' }, a.site));
  return s;
}
function linhaComparacao(a) {
  const c = comparacao(a);
  if (!c) return null;
  const pct = Math.round(Math.abs(c.dif) * 100);
  if (c.dif <= -0.05) return el('div', { class: 'comparacao abaixo', title: `Mediana de ${brl.format(c.ref)}/m² em ${c.n} anúncios` }, `${pct}% abaixo da mediana de ${c.nome}`);
  if (c.dif >= 0.05) return el('div', { class: 'comparacao acima', title: `Mediana de ${brl.format(c.ref)}/m² em ${c.n} anúncios` }, `${pct}% acima da mediana de ${c.nome}`);
  return el('div', { class: 'comparacao acima' }, `Na mediana de ${c.nome}`);
}
function deQuem(a) {
  const m = E.marcas.get(a.id);
  if (!m) return null;
  const rot = { favorito: 'favorito', visitar: 'quer visitar', descartado: 'descartou' };
  const itens = [...m.values()].filter((x) => x.usuario !== E.eu && (x.status || x.nota))
    .map((x) => el('span', {}, `${E.perfis.get(x.usuario)?.nome.split(' ')[0] || 'Outro'}: ${x.status ? rot[x.status] : 'deixou nota'}`));
  return itens.length ? el('div', { class: 'de-quem' }, itens) : null;
}

function botaoMarca(a, status, rotulo, nomeIcone, classe = '') {
  const ativo = minhaMarca(a.id)?.status === status;
  return el('button', { type: 'button', class: `acao ${classe}`, 'aria-pressed': String(ativo), 'aria-label': rotulo,
    onclick: (ev) => { ev.stopPropagation(); marcar(a.id, ativo ? null : status); } },
  icone(nomeIcone), el('span', { class: 'rotulo' }, rotulo));
}

function card({ a, repetidos }) {
  const foto = linkSeguro(a.foto, HOSTS_FOTO);
  const link = linkSeguro(a.link, HOSTS_LINK);
  const li = el('li', { class: `card${minhaMarca(a.id)?.status === 'descartado' ? ' descartado' : ''}`, 'data-id': a.id });
  li.append(
    el('button', { type: 'button', class: 'card-foto', 'aria-label': `Ver detalhes: ${a.quadra || a.regiao}`, onclick: () => abrirDetalhe(a.id, repetidos) },
      foto ? el('img', { src: foto, alt: '', loading: 'lazy', decoding: 'async', width: 400, height: 300 }) : el('span', { class: 'sem-foto' }, 'Sem foto'),
      el('div', { class: 'selos' }, selos(a))),
    el('div', { class: 'card-info' },
      textoPreco(a),
      el('div', { class: 'local' }, a.quadra || 'Quadra não informada', el('span', { class: 'regiao' }, ` · ${a.regiao}`)),
      el('div', { class: 'ficha' }, ficha(a)),
      linhaComparacao(a),
      a.titulo ? el('div', { class: 'titulo-anuncio' }, a.titulo) : null,
      repetidos.length ? el('div', { class: 'repetidos' }, `Também anunciado ${repetidos.length === 1 ? 'em mais 1 anúncio' : `em mais ${repetidos.length} anúncios`}`) : null,
      deQuem(a)),
    el('div', { class: 'card-acoes' },
      botaoMarca(a, 'favorito', 'Favorito', 'coracao'),
      botaoMarca(a, 'visitar', 'Visitar', 'visitar'),
      botaoMarca(a, 'descartado', 'Descartar', 'descartar', 'descartar'),
      link ? el('a', { class: 'acao site', href: link, target: '_blank', rel: 'noopener noreferrer' }, icone('sair'), el('span', { class: 'rotulo' }, 'Anúncio')) : null));
  return li;
}

// ---------------------------------------------------------------- marcações (atualização otimista)

async function marcar(id, status) {
  const antes = minhaMarca(id);
  const nota = antes?.nota || null;
  const novo = { anuncio_id: id, usuario: E.eu, status, nota, atualizado_em: new Date().toISOString() };
  if (!E.marcas.has(id)) E.marcas.set(id, new Map());
  if (!status && !nota) E.marcas.get(id).delete(E.eu); else E.marcas.get(id).set(E.eu, novo);
  redesenharCard(id);
  const r = !status && !nota
    ? await sb.from('marcacoes').delete().eq('anuncio_id', id).eq('usuario', E.eu)
    : await sb.from('marcacoes').upsert({ anuncio_id: id, usuario: E.eu, status, nota, atualizado_em: novo.atualizado_em });
  if (r.error) {
    if (antes) E.marcas.get(id).set(E.eu, antes); else E.marcas.get(id).delete(E.eu);
    redesenharCard(id);
    avisar('Não consegui salvar. Tente de novo.');
    return;
  }
  const msg = { favorito: 'Marcado como favorito', visitar: 'Marcado para visitar', descartado: 'Descartado. Veja em Mostrar > Descartados.' };
  avisar(status ? msg[status] : 'Marcação removida');
}

function redesenharCard(id) {
  const velho = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  const item = E.visiveis.find((x) => x.a.id === id);
  if (velho && item) velho.replaceWith(card(item));
  if ($('#detalhe').open && $('#detalhe').dataset.id === id) abrirDetalhe(id, item?.repetidos || [], true);
}

// ---------------------------------------------------------------- detalhe

async function abrirDetalhe(id, repetidos = [], manterRolagem = false) {
  const a = E.porId.get(id); if (!a) return;
  const dlg = $('#detalhe'); const corpo = $('#detalhe-corpo');
  dlg.dataset.id = id;
  const rolagem = dlg.scrollTop;
  if (!dlg.open) { corpo.replaceChildren(el('p', { class: 'vazio' }, 'Carregando…')); dlg.showModal(); }
  const [{ data: d, error }, { data: hist }] = await Promise.all([
    sb.from('anuncios').select('fotos,descricao,iptu,anunciante,creci,atualizado_no_site').eq('id', id).single(),
    sb.from('precos').select('em,preco,condominio').eq('anuncio_id', id).order('em'),
  ]);
  if (error) { corpo.replaceChildren(el('p', { class: 'vazio' }, 'Não consegui abrir o anúncio.')); return; }
  const fotos = (d.fotos || []).map((u) => linkSeguro(u, HOSTS_FOTO)).filter(Boolean);
  const link = linkSeguro(a.link, HOSTS_LINK);
  const minha = minhaMarca(id);
  const dado = (rot, val) => (val === null || val === undefined || val === '' ? null : el('div', {}, el('dt', {}, rot), el('dd', {}, val)));
  const custoMensal = a.tipo === 'Aluguel' && a.preco ? Number(a.preco) + Number(a.condominio || 0) + Number(d.iptu || 0) / 12 : null;
  const outras = [...(E.marcas.get(id)?.values() || [])].filter((m) => m.usuario !== E.eu && m.nota);
  const area = el('textarea', { id: 'nota', maxlength: '2000', placeholder: 'Ex.: liguei para o corretor, visita sábado 10h, prédio sem elevador' });
  area.value = minha?.nota || '';
  const mapsUrl = a.latitude && a.longitude ? `https://www.google.com/maps/search/?api=1&query=${a.latitude},${a.longitude}` : null;

  corpo.replaceChildren(
    fotos.length ? el('div', { class: 'galeria', tabindex: '0', 'aria-label': `${fotos.length} fotos; role para o lado` },
      fotos.map((u, i) => el('img', { src: u, alt: `Foto ${i + 1} de ${fotos.length}`, loading: i < 2 ? 'eager' : 'lazy', width: 640, height: 480 }))) : null,
    el('div', { class: 'detalhe-texto' },
      el('div', { class: 'detalhe-topo' },
        el('div', {}, el('h2', { id: 'detalhe-titulo' }, `${a.quadra || 'Quadra não informada'} · ${a.regiao}`),
          el('p', { class: 'suave', style: 'margin:4px 0 0' }, a.endereco || '')),
        el('button', { type: 'button', class: 'fechar', 'aria-label': 'Fechar', onclick: () => dlg.close() }, '×')),
      textoPreco(a),
      linhaComparacao(a),
      el('dl', { class: 'dados' },
        dado('Custo mensal estimado', custoMensal ? brl.format(custoMensal) : null),
        dado('Condomínio', a.condominio ? brl.format(a.condominio) : null),
        dado('IPTU', d.iptu ? brl.format(d.iptu) : null),
        dado('Área', a.area_m2 ? `${num.format(a.area_m2)} m²` : null),
        dado('R$ por m²', a.preco_m2 ? brl.format(a.preco_m2) : null),
        dado('Quartos', a.quartos), dado('Suítes', a.suites), dado('Banheiros', a.banheiros), dado('Vagas', a.vagas),
        dado('Andar', a.andar),
        dado('Site', a.site), dado('Anunciante', d.anunciante), dado('CRECI', d.creci),
        dado('Visto pela primeira vez', dataCurta.format(new Date(a.primeiro_visto))),
        dado('Atualizado no site', d.atualizado_no_site ? dataCurta.format(new Date(d.atualizado_no_site)) : null)),
      el('div', { class: 'linha-acoes' },
        botaoMarca(a, 'favorito', 'Favorito', 'coracao'), botaoMarca(a, 'visitar', 'Visitar', 'visitar'),
        botaoMarca(a, 'descartado', 'Descartar', 'descartar', 'descartar'),
        link ? el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir anúncio no site') : null,
        mapsUrl ? el('a', { href: mapsUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Ver no Google Maps') : null),
      el('div', { class: 'nota-bloco' },
        el('label', { for: 'nota' }, 'Minha nota (a outra pessoa também vê)'), area,
        el('div', {}, el('button', { type: 'button', class: 'botao', onclick: () => salvarNota(id, area.value) }, 'Salvar nota')),
        outras.map((m) => el('p', { style: 'margin:0' }, el('b', {}, `${E.perfis.get(m.usuario)?.nome || 'Outro'}: `), m.nota))),
      hist && hist.length > 1 ? el('div', {}, el('h3', { style: 'font-size:16px;margin-bottom:6px' }, 'Histórico de preço'),
        el('ol', { class: 'historico' }, hist.map((h) => el('li', {}, `${dataCurta.format(new Date(h.em))}: ${h.preco ? brl.format(h.preco) : 'sem preço'}${h.condominio ? `, condomínio ${brl.format(h.condominio)}` : ''}`)))) : null,
      repetidos.length ? el('div', {}, el('h3', { style: 'font-size:16px;margin-bottom:6px' }, 'Outros anúncios do mesmo imóvel'),
        el('ul', { class: 'historico' }, repetidos.map((r) => {
          const l = linkSeguro(r.link, HOSTS_LINK);
          return el('li', {}, `${r.site}: ${r.preco ? brl.format(r.preco) : 'sem preço'} `, l ? el('a', { href: l, target: '_blank', rel: 'noopener noreferrer' }, 'abrir') : null);
        }))) : null,
      d.descricao ? el('div', {}, el('h3', { style: 'font-size:16px;margin-bottom:6px' }, 'Descrição do anunciante'), el('p', { class: 'descricao' }, d.descricao)) : null));
  if (manterRolagem) dlg.scrollTop = rolagem;
}

async function salvarNota(id, texto) {
  const st = minhaMarca(id)?.status || null;
  const nota = texto.trim().slice(0, 2000) || null;
  const r = !st && !nota
    ? await sb.from('marcacoes').delete().eq('anuncio_id', id).eq('usuario', E.eu)
    : await sb.from('marcacoes').upsert({ anuncio_id: id, usuario: E.eu, status: st, nota, atualizado_em: new Date().toISOString() });
  if (r.error) { avisar('Não consegui salvar a nota. Tente de novo.'); return; }
  if (!E.marcas.has(id)) E.marcas.set(id, new Map());
  if (!st && !nota) E.marcas.get(id).delete(E.eu); else E.marcas.get(id).set(E.eu, { anuncio_id: id, usuario: E.eu, status: st, nota });
  avisar('Nota salva');
  redesenharCard(id);
}

// ---------------------------------------------------------------- mapa

function desenharMapa() {
  const div = $('#mapa');
  if (!window.L) { div.textContent = 'O mapa não carregou. Verifique a conexão.'; return; }
  if (!E.mapa) {
    E.mapa = L.map(div, { scrollWheelZoom: true }).setView([-15.7942, -47.8822], 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(E.mapa);
    E.camada = L.layerGroup().addTo(E.mapa);
  }
  setTimeout(() => E.mapa.invalidateSize(), 50);
  E.camada.clearLayers();
  const verde = getComputedStyle(document.documentElement).getPropertyValue('--bom').trim() || '#1f6b45';
  const pontos = [];
  for (const { a, repetidos } of E.visiveis.slice(0, 3000)) {
    if (!a.latitude || !a.longitude) continue;
    // coordenada fora do Plano Piloto é erro do anunciante: não entra no mapa
    if (a.latitude < -15.92 || a.latitude > -15.68 || a.longitude < -47.98 || a.longitude > -47.78) continue;
    const c = comparacao(a);
    const bom = c && c.dif <= -0.05;
    const m = L.circleMarker([a.latitude, a.longitude], { radius: 7, weight: 1, color: '#1d1b16', fillColor: bom ? verde : '#9b958a', fillOpacity: 0.85 });
    const pop = el('div', {}, el('b', {}, a.preco ? brl.format(a.preco) : 'Sem preço'), el('br'),
      `${a.quadra || a.regiao} · ${ficha(a)}`, el('br'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => abrirDetalhe(a.id, repetidos) }, 'Ver detalhes'));
    m.bindPopup(pop);
    m.addTo(E.camada);
    pontos.push([a.latitude, a.longitude]);
  }
  if (pontos.length) E.mapa.fitBounds(pontos, { padding: [24, 24], maxZoom: 16 });
}

function trocarVisao(v) {
  E.visao = v;
  document.querySelectorAll('[data-visao]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.visao === v)));
  $('#lista').hidden = v !== 'lista'; $('#mais').hidden = true;
  $('#mapa').hidden = v !== 'mapa'; $('#mapa-nota').hidden = v !== 'mapa';
  renderizar();
}

// ---------------------------------------------------------------- ligação dos eventos

document.addEventListener('DOMContentLoaded', () => {
  if (!window.supabase) { document.body.replaceChildren(el('p', { class: 'vazio' }, 'Não consegui carregar a página. Verifique a conexão e recarregue.')); return; }
  sb = window.supabase.createClient(CFG.url, CFG.chave, {
    db: { schema: 'imoveis' }, auth: { persistSession: true, autoRefreshToken: true, storageKey: 'imoveis-sessao' } });
  $('#form-login').addEventListener('submit', entrar);
  $('#sair').addEventListener('click', sair);
  $('#atualizar').addEventListener('click', () => { esqueleto(); carregar().catch(() => avisar('Não consegui recarregar.')); });
  let espera;
  $('#filtros').addEventListener('input', (ev) => {
    clearTimeout(espera);
    espera = setTimeout(() => {
      lerFiltrosDoForm();
      if (ev.target.name === 'tipo' || ev.target.name === 'regiao') montarQuadras();
      renderizar();
    }, ev.target.tagName === 'INPUT' && ev.target.type !== 'radio' && ev.target.type !== 'checkbox' ? 300 : 0);
  });
  $('#filtros').addEventListener('submit', (ev) => ev.preventDefault());
  $('#limpar').addEventListener('click', () => { E.filtros = { ...PADRAO }; aplicarFiltrosNoForm(); montarQuadras(); renderizar(); });
  $('#mais').addEventListener('click', maisCards);
  document.querySelectorAll('[data-visao]').forEach((b) => b.addEventListener('click', () => trocarVisao(b.dataset.visao)));
  $('#detalhe').addEventListener('click', (ev) => { if (ev.target === $('#detalhe')) $('#detalhe').close(); });
  sb.auth.onAuthStateChange((evento) => { if (evento === 'SIGNED_OUT') { $('#app').hidden = true; $('#login').hidden = false; $('#usuario').hidden = true; } });
  iniciar();
});
