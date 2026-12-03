// Hedge Tracker -- app web.
//
// Roda igual no PC e no celular: e a mesma pagina, o mesmo Supabase. O PC nao
// serve nada -- o coletor la e headless.
//
// Divisao de escrita: este app so mexe no que e decisao humana (custo, payout,
// status, comentario, classificacao de conta). Execucoes, trades e vinculos sao
// do coletor, e aparecem aqui somente como leitura.

import {
  load, save, manualPatch, supabase, currentUser, signInWithPassword,
  signInWithEmail, changePassword, signOut,
} from "./db.js?v=1957635992";
import {
  money, money0, num, signClass, day, stamp, monthLabel, esc,
  STATUS_LABEL, PHASE_LABEL, statusLabel, statusOptions, phaseLabel, phasesFor,
  magicSourcePart, accountShort, signedCash, CONSISTENCY_SLACK_PCT,
} from "./util.js?v=1957635992";
import {
  equityCurve, equityFinal, firmBreakdown, accountProgress,
} from "./charts.js?v=1957635992";
import { cell, locked, wireEditables } from "./editable.js?v=1957635992";
import { exportChallenges } from "./export.js?v=1957635992";
import { mountPlanPicker } from "./plan-picker.js?v=1957635992";
import { nextLiveLot } from "./next-lot.js?v=1957635992";
import { buildPlan, monthOf, sessionDay, weekOf } from "./plan.js?v=1957635992";
import { grossFromProof, mountProofZone, netAboveNote } from "./proof.js?v=1957635992";
import { filterForFirm } from "./firm-accounts.js?v=1957635992";
import { currentPhase, newerAttempt, planReset } from "./reset-account.js?v=1957635992";
import {
  ALL, machineNames, keep as keepOfMachine, keepByAccount, keepChallenges, collectorAlerts,
} from "./machine.js?v=1957635992";
import { loader,
  renderTabs, placePill, tabCount, notify, initTabsHover, setIsland, islandSay,
  initProfile, raf, odo, burst, landOn, blob, deltaChip,
} from "./skin.js?v=1957635992";
import { mountField, fieldEvent, fieldExit, fieldBox, fieldSize } from "./field.js?v=1957635992";
import { firmMark, logoBg, logoInner } from "./logos.js?v=1957635992";
import { startTour } from "./tour.js?v=1957635992";

const view = document.getElementById("view");
const modal = document.getElementById("modal");
// O detalhe do challenge e uma folha que entra pela direita (no celular, por
// baixo); os outros dialogos continuam centrados. A classe vai no proprio
// <dialog>, entao cada abertura declara a forma que quer.
function showModal(cls = "") { modal.className = cls; if (!modal.open) modal.showModal(); }
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
function closeModal() {
  if (!modal.open) return;
  if (!modal.classList.contains("side") || reduceMotion) { modal.close(); return; }
  modal.classList.add("out");
  setTimeout(() => { modal.classList.remove("out"); modal.close(); }, 230);
}
// Esc e clique no fundo fecham a folha com a mesma animacao de saida.
modal.addEventListener("cancel", (e) => { if (modal.classList.contains("side")) { e.preventDefault(); closeModal(); } });
modal.addEventListener("click", (e) => { if (e.target === modal && modal.classList.contains("side")) closeModal(); });

const PAGES = [
  { id: "overview",   label: "Overview" },
  { id: "challenges", label: "Challenges" },
  { id: "plan",       label: "Plan" },
  { id: "unassigned", label: "Unassigned" },
  { id: "config",     label: "Setup" },
  // So para quem tem linha em accounting_settings -- ver renderNav.
  { id: "accounting", label: "Accounting" },
  { id: "issues",     label: "Report" },
];

// Onde a máquina escolhida fica guardada. Declarada ANTES de `state`: `state`
// chama `readMachine()` ao nascer, e uma const declarada depois ainda está na
// zona morta -- o erro cairia no catch e a escolha salva seria perdida em
// silêncio a cada carregamento.
const MACHINE_KEY = "tracking:machine";

const state = {
  page: "overview",
  filters: { status: "", firm: "", month: "", q: "" },
  // Alimentado sempre que o journal e carregado, para a barra de status nao
  // precisar de uma consulta so dela.
  totals: { pnl: null, challenges: null },
  email: "",
  // Quantos reportes estao abertos. Fica no menu para o problema nao ficar
  // esquecido num canto: quem reportou ve que ainda esta la, e quem mantem ve
  // que tem coisa para olhar.
  openIssues: 0,
  isAdmin: false,
  // Linha aberta na tela Hedge e filtro da lista. Ficam no estado para a
  // escolha sobreviver ao redesenho da tela a cada clique.
  // O grupo das encerradas comeca fechado: elas sao historico, nao decisao.
  hedgeClosed: false,
  // Sub-aba aberta no Setup.
  setupTab: "register",
  // Fila de contas novas: o padrão mostra só a última semana. Ver o histórico
  // inteiro é escolha explícita -- ver o comentário em `renderConfig`.
  showAllNew: false,
  // Quantas informações o coletor não tem como descobrir e continuam em branco.
  // Fica no menu pelo mesmo motivo dos reportes: buraco esquecido vira número
  // errado que ninguém questiona.
  pendingSetup: 0,
  // Linha das contas estouradas na aba Challenges: fechada por padrão.
  failedOpen: false,
  // Máquina em foco e as que existem. Quem tem VPS separada por conjunto de
  // contas não quer a lista de uma misturada com a da outra; `ALL` mostra tudo,
  // como sempre foi. A escolha é da pessoa e do navegador, não do banco: é
  // preferência de tela, e cada aparelho dela pode olhar uma máquina diferente.
  machine: readMachine(),
  machines: [],
  // Quantas contas ja operaram na sessao de hoje (a ilha do cabecalho).
  tradedToday: null,
  // Challenges: Operate mostra o que se opera, Money o dinheiro.
  // Os ultimos eventos do coletor, para o feed da Overview.
  feed: [],
  // Linha de accounting_settings do dono. `undefined` = ainda nao perguntou;
  // null = nao usa contabilidade (a faixa e a aba nunca aparecem).
  accounting: undefined,
};

function readMachine() {
  try {
    return localStorage.getItem(MACHINE_KEY) || ALL;
  } catch {
    return ALL;   // janela anônima: vale só para esta sessão
  }
}

function setMachine(next) {
  setMachineQuiet(next);
  go(state.page);
}

// ------------------------------------------------------------------- helpers

// Nome do comprovante no bucket: data, mesa e conta, com a extensao do que
// foi colado (print do clipboard vem como image/png, sem nome).
function proofFileName(firm, accounts, date, file) {
  const ext = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[file.type]
    || (file.name || "").split(".").pop() || "bin";
  const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${date}-${slug(firm) || "firm"}-${slug(accounts) || "acct"}.${ext}`;
}

function toast(message, ms = 2600) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/**
 * Dias operados que uma consistência de `pct` exige, no mínimo.
 *
 * Com N dias o melhor dia nunca fica abaixo de 1/N do total -- é divisão, não
 * é sorte. Um teto de 40% portanto precisa de `ceil(100/40) = 3` dias, e
 * cadastrar "mínimo 2 dias + 40%" descreve uma conta que ninguém passa nunca.
 *
 * Aconteceu: um plano com essas duas regras segurou uma avaliação aprovada em
 * `phase1` -- melhor dia 50%, limite 40% -- enquanto a mesa já tinha liberado a
 * conta funded. A mesma conta que o cronograma do coletor usa.
 */
function daysForConsistency(pct) {
  const n = Number(pct);
  return n > 0 ? Math.ceil(100 / n) : 0;
}

/**
 * Por que a conta funded pode, ou não pode, sacar hoje.
 *
 * As duas políticas da mesa contam coisas diferentes: a Daily prende um
 * colchão e libera o que passa dele todo dia; a Flex não prende nada e só
 * paga a cada 5 dias vencedores, com piso por dia. Mostrar "$0,00" nas duas
 * esconde justamente o que falta para o dinheiro sair.
 */
function withdrawableWhy(c) {
  if (c.split_pct == null) return "no split set — counting 100% of the funded profit";
  if (!c.payout_policy) {
    return "no payout policy picked — counting the whole profit as withdrawable, "
      + "which is the old behaviour";
  }
  const policy = c.payout_policy_label || c.payout_policy;
  if (Number(c.winning_days_left) > 0) {
    const total = Number(c.winning_days) + Number(c.winning_days_left);
    return `${policy}: ${c.winning_days} of ${total} winning days done`
      + `${c.payout_winning_day_min
          ? ` — a day counts from ${money0(c.payout_winning_day_min)} up` : ""}.`
      + ` Nothing can be requested before that. Then`
      + `${c.payout_pct ? ` ${num(c.payout_pct, 0)}% of total profit` : ""}`
      + `${c.payout_cap ? `, up to ${money0(c.payout_cap)} per payout` : ""}.`;
  }
  return `${policy}: ${money0(c.funded_withdrawable)} can be requested today.`
    + `${Number(c.funded_locked)
        ? ` ${money0(c.funded_locked)} must stay in the account as buffer — it goes`
          + ` if the account breaches, so it is not counted in Total.`
        : ""}`;
}

/** A linha fina embaixo do valor: o que segura o saque. */
function withdrawableNote(c) {
  // Ciclo fechado e a conta operando de novo: o dinheiro caiu e ninguem
  // lancou. Enquanto nao lancar, este numero mostra dinheiro que ja saiu.
  if (c.traded_after_cycle) return `<div class="sub" title="cycle closed and the account traded again: payout not recorded?">⚠ payout?</div>`;
  if (Number(c.winning_days_left) > 0) {
    const total = Number(c.winning_days) + Number(c.winning_days_left);
    return `<div class="sub" title="winning days towards the next payout">${c.winning_days}/${total} days</div>`;
  }
  return Number(c.funded_locked)
    ? `<div class="sub">+${money0(c.funded_locked)} buffer</div>` : "";
}

/**
 * Por que "Total PnL" e "Total" diferem.
 *
 * O Total conta o lucro funded que a mesa ainda não pagou, porque ele vira
 * payout no saque seguinte. Mas ele some junto se a conta estourar antes
 * disso, e é por isso que existem as duas colunas: uma responde "quanto esta
 * conta já me deu", a outra "quanto ela vale se tudo correr bem".
 */
/**
 * A conta desta linha, com quanto ela ainda pode perder antes de estourar.
 *
 * O número sai de `account_progress`, que já desconta o que foi sacado: sacar
 * tira dinheiro do saldo e aproxima do chão, mesmo que o P&L das trades não
 * mude. Na conta funded do Adil dá $2.619,94, e o saldo medido pelo
 * NinjaTrader confirma em 46 centavos -- $52.720,40 contra o chão em $50.100.
 *
 * Um challenge pode ter duas contas (avaliação e funded). A que importa é a da
 * ETAPA corrente; conta estourada não tem folga nenhuma a mostrar.
 */
function accountToBlow(challenge, progress) {
  const doChallenge = progress.filter((p) => p.challenge_id === challenge.id);
  const alvo = doChallenge.find((p) => p.phase === PHASE_OF_STATUS[challenge.status])
    || doChallenge[0];
  return alvo && !alvo.blown && alvo.drawdown_room != null ? alvo : null;
}

function cashWhy(c) {
  const naMesa = Number(c.funded_withdrawable) || 0;
  return "money already settled: cost, hedge and payouts received."
    + (naMesa
      ? ` ${money0(naMesa)} of funded profit is still at the firm — that is in`
        + ` Total, not here, and it goes if the account breaches.`
      : " Nothing pending at the firm, so it matches Total.");
}

/**
 * Lê o nome da conta pelo padrão da mesa. Espelha `core/naming.parse_account_name`.
 *
 * O Python aceita `(?P<x>)`, o JS só `(?<x>)`; traduzir antes evita rejeitar um
 * padrão que funciona no coletor.
 */
// As letras que a mesa escreve no nome dizem como a conta PAGA: FTDFYSL**D**
// paga todo dia, FTDFYSL**X** paga a cada cinco dias vencedores. Espelha
// `core/naming.POLICY_GROUPS` -- o nome do grupo é a própria política, então
// mesa nova precisa só de regex, sem tabela de tradução de letra.
const POLICY_GROUPS = ["daily", "flex"];

function parseAccountName(name, pattern) {
  if (!pattern || !name) return null;
  try {
    const m = new RegExp(pattern.replace(/\(\?P</g, "(?<")).exec(name.trim());
    if (!m) return null;
    const groups = m.groups || {};
    return {
      funded: Boolean(groups.funded),
      // O padrão escreve o tamanho em milhares, como a mesa escreve.
      size: groups.size ? Number(groups.size) * 1000 : null,
      policy: POLICY_GROUPS.find((nome) => groups[nome]) || null,
      // Qualquer outro grupo nomeado que casou é o produto (`firm_plans.product`):
      // a MyFundedFutures não escreve o tamanho no nome, mas escreve BLDR/REOD.
      product: Object.keys(groups).find((nome) => groups[nome]
        && !["size", "funded", ...POLICY_GROUPS].includes(nome)) || null,
    };
  } catch {
    return null;   // Padrão inválido não pode derrubar a tela de pendências.
  }
}

/**
 * O que dá para saber de uma fonte descoberta só pelo NOME dela.
 *
 * "rather than me manually going through many account numbers just to find the
 * right one to add" -- com 161 contas Tradeify na lista, achar a que acabou de
 * ser comprada é o trabalho todo. E o nome já responde: `TDFYSL50875965103` é
 * Tradeify, 50k, avaliação.
 *
 * O que o nome NÃO resolve é qual linha de `firm_plans` descreve a compra,
 * porque quem opera a mesma mesa há meses acumula várias do mesmo tamanho --
 * um dos usuários tem três Tradeify 50k com as mesmas regras.
 *
 * A ordem de desempate, da mais forte para a mais fraca:
 *
 *   1. o plano marcado como preferido;
 *   2. candidato único, que não tem o que desempatar;
 *   3. o MAIS USADO por ele naquela mesa e tamanho -- 22 das 30 contas
 *      Tradeify 50k de um deles apontam para o mesmo plano, então o palpite
 *      acerta e ninguém precisa configurar nada antes de usar.
 *
 * O passo 3 é heurística, e `infer_plan` continua proibido de fazer isso: lá o
 * coletor grava sozinho, sem ninguém ver, e foi essa desistência que impediu
 * uma conta NinjaTrader de virar plano CFD. Aqui é diferente -- a escolha
 * aparece escrita na linha, num select, e só vira challenge quando a pessoa
 * confirma. Empate de uso também desiste: sem maioria não há palpite honesto.
 *
 * Devolve `null` quando nenhum padrão de mesa casa: fonte não reconhecida
 * continua indo para o cadastro manual, que nunca deixou de existir.
 */
function identifySource(source, firms, plans, usage = new Map()) {
  if (!source?.login_or_name) return null;
  for (const firm of firms) {
    if (firm.platform !== source.platform) continue;
    const lido = parseAccountName(source.login_or_name, firm.account_pattern);
    if (!lido) continue;
    // Nem todo padrao captura o tamanho: `^BGF\d{6,}$` identifica a mesa e mais
    // nada. Sem tamanho a mesa inteira vira candidata, e o desempate abaixo
    // decide -- quem so opera um tamanho naquela mesa cai no caso de plano
    // unico e resolve do mesmo jeito.
    const candidatos = plans.filter((pl) => pl.firm_id === firm.id
      && (lido.size == null || Number(pl.account_size) === lido.size)
      && (lido.product == null || String(pl.product || "").toLowerCase() === lido.product.toLowerCase()));

    // Tamanhos diferentes não se desempatam por uso: a Top One chama toda conta
    // de TOF + número, e com 50k e 100k a maioria jogava a 100k no plano de 50k.
    // O coletor decide pelo saldo; aqui a pessoa escolhe.
    const tamanhos = new Set(candidatos.map((pl) => Number(pl.account_size)));
    if (lido.size == null && tamanhos.size > 1) {
      return { firm, parsed: lido, plan: null, why: "pick the size",
        tellsFunded: /\(\?P?<funded>/.test(firm.account_pattern || ""), candidates: candidatos };
    }
    let plan = candidatos.find((pl) => pl.is_preferred) || null;
    let why = plan ? "preferred" : "";
    if (!plan && candidatos.length === 1) {
      [plan] = candidatos;
      why = "only plan for this size";
    }
    if (!plan && candidatos.length > 1) {
      const ranked = candidatos
        .map((pl) => ({ pl, uso: usage.get(pl.id) || 0 }))
        .sort((a, b) => b.uso - a.uso);
      // Maioria de verdade: dois planos empatados em uso não elegem nenhum.
      if (ranked[0].uso > 0 && ranked[0].uso > ranked[1].uso) {
        plan = ranked[0].pl;
        why = `most used — ${ranked[0].uso} accounts`;
      }
    }
    // O padrao desta mesa sabe dizer que a conta e funded?
    //
    // `^LF(?:E|(?<funded>F))\d+$` sabe: a letra muda. `^BGF\d{6,}$` nao sabe --
    // a Blue Guardian nomeia a funded igual a avaliacao. Sem o grupo, `funded`
    // sai false porque o padrao nao enxerga, e nao porque a conta e compra.
    //
    // A diferenca importa: tratar uma funded como compra criaria um challenge
    // novo com custo que nao houve, e deixaria a funded de verdade sem ligacao
    // com a avaliacao que a originou.
    const tellsFunded = /\(\?P?<funded>/.test(firm.account_pattern || "");
    return { firm, parsed: lido, plan, why, tellsFunded, candidates: candidatos };
  }
  return null;
}

/**
 * Dias mínimos EFETIVOS: o maior entre o que a mesa pede e o que a
 * consistência obriga. É a mesma conta que a view faz, e é o que impede o par
 * contraditório -- mínimo 2 com teto de 40% -- de voltar a existir.
 */
function effectiveMinDays(minDays, consistencyPct) {
  return Math.max(Number(minDays) || 0, daysForConsistency(consistencyPct));
}

/** Explica o mínimo quando é a consistência que manda, não o campo. */
function daysNote(minDays, consistencyPct) {
  const efetivo = effectiveMinDays(minDays, consistencyPct);
  if (!efetivo || efetivo <= (Number(minDays) || 0)) return "";
  return `${num(consistencyPct, 0)}% consistency needs at least ${efetivo}`
       + ` trading days — with fewer, the best day passes the cap by division.`
       + ` This plan asks for ${Number(minDays) || 0}, so ${efetivo} apply.`;
}

/**
 * Transforma um botão em confirmação de dois toques.
 *
 * O primeiro clique troca o rótulo pelo aviso e arma; o segundo executa. Se
 * nada acontecer em quatro segundos ele desarma sozinho -- um botão que fica
 * armado para sempre acaba disparando sem querer no clique seguinte.
 */
function armDelete(button, warning, onConfirm) {
  const original = button.textContent;
  let armed = false;
  let timer = null;

  button.onclick = () => {
    if (armed) {
      clearTimeout(timer);
      return onConfirm();
    }
    armed = true;
    button.textContent = warning;
    button.classList.add("armed");
    timer = setTimeout(() => {
      armed = false;
      button.textContent = original;
      button.classList.remove("armed");
    }, 4000);
  };
}

function badge(kind, label) {
  return `<span class="badge ${esc(kind)}">${esc(label)}</span>`;
}

function cash(v) {
  return `<span class="${signClass(v)}">${money(v)}</span>`;
}

async function guard(fn, okMessage) {
  try {
    const result = await fn();
    if (okMessage) toast(okMessage);
    return result;
  } catch (err) {
    toast(`Error: ${err.message}`);
    throw err;
  }
}

function render(html) {
  view.innerHTML = html;
}

// A ilha do cabecalho: so o que e verdade -- quantas contas ja operaram hoje
// (ou quantos challenges ha) e o relogio UTC. Tema, maquina e saida moram no
// cartao do perfil, atras do avatar.
function renderStatus() {
  const utc = document.getElementById("utc");
  if (utc) utc.textContent = new Date().toISOString().slice(11, 19);
  const island = document.getElementById("status");
  const avatar = document.getElementById("avatar");
  if (!state.email) {
    if (island) island.hidden = true;
    if (avatar) avatar.hidden = true;
    return;
  }
  if (island) island.hidden = false;
  if (avatar) avatar.hidden = false;
  const { challenges } = state.totals;
  setIsland(state.tradedToday != null ? `${state.tradedToday} traded today`
    : challenges != null ? `${challenges} challenges` : "live");
}

// Ícones do cabeçalho. Desenhados, não emoji: emoji muda de forma e de cor a
// cada sistema, e num cabeçalho de duas cores isso aparece.
const ICON = {
  reload: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path
    d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5"></path></svg>`,
  signout: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path
    d="M18.36 6.64A9 9 0 0 1 20.77 15a9 9 0 0 1-17.54 0 9 9 0 0 1 2.41-8.36"></path><line
    x1="12" y1="2" x2="12" y2="12"></line></svg>`,
};

function setTotals(journal) {
  state.totals = {
    pnl: journal.reduce((a, c) => a + Number(c.total_pnl || 0), 0),
    challenges: journal.length,
  };
  renderStatus();
}

/**
 * A conta é a que está VALENDO no challenge agora?
 *
 * Um challenge passa por mais de uma conta: a avaliação em uma, a funded em
 * outra que a mesa libera depois. As duas ficam em `account_progress`, porque
 * lá a linha é por conta. Mostrar as duas lado a lado no painel sugere duas
 * operações em curso quando é uma só -- e pior, a antiga aparece com o mesmo
 * multiplicador da nova, como se ainda houvesse o que hedgear nela.
 *
 * Conta sem challenge continua aparecendo: ela não está superada, está sem
 * cadastro, e é isso que o aviso de pendências cobra.
 */
const PHASE_OF_STATUS = { phase1: "P1", phase2: "P2", funded: "FUNDED" };

function isCurrentPhase(a) {
  if (!a.challenge_status || !a.phase) return true;
  // `passed` ainda está na conta da avaliação: a funded não chegou.
  if (a.challenge_status === "passed") return a.phase !== "FUNDED";
  const expected = PHASE_OF_STATUS[a.challenge_status];
  return !expected || a.phase === expected;
}

function empty(message) {
  return `<div class="empty">${esc(message)}</div>`;
}

// -------------------------------------------------------------------- login

function renderLogin() {
  render(`
    <div class="panel login">
      <h2>Trackator</h2>
      <div class="sub">the hedge, in one place · sign in</div>
      <div class="panel-body">
        <div class="field"><label>Email</label>
          <input id="email" type="email" autocomplete="username" placeholder="voce@exemplo.com">
        </div>
        <div class="field" style="margin-top:10px"><label>Password</label>
          <input id="password" type="password" autocomplete="current-password">
        </div>
        <button class="btn" id="signin" style="margin-top:14px;width:100%">Sign in</button>

        <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--line)">
          <button class="btn ghost" id="magic" style="width:100%">Email me a link instead</button>
          <p class="muted" style="margin:12px 0 0;font-size:11px;line-height:1.7">
            The link is single use — some email providers open it before you do,
            and then it is already spent. Password always works.
          </p>
        </div>
      </div>
    </div>`);

  const email = document.getElementById("email");
  const password = document.getElementById("password");
  const signin = document.getElementById("signin");

  const submit = async () => {
    if (!email.value.trim() || !password.value) return toast("Email and password");
    signin.disabled = true;
    try {
      await signInWithPassword(email.value.trim(), password.value);
    } catch (err) {
      toast(`Error: ${err.message}`);
    } finally {
      signin.disabled = false;
    }
  };

  signin.onclick = submit;
  password.onkeydown = (e) => { if (e.key === "Enter") submit(); };
  email.onkeydown = (e) => { if (e.key === "Enter") password.focus(); };

  document.getElementById("magic").onclick = async () => {
    if (!email.value.trim()) return toast("Enter your email");
    try {
      await signInWithEmail(email.value.trim());
      toast("Link sent — check your email");
    } catch (err) {
      toast(`Error: ${err.message}`);
    }
  };

  email.focus();
}

// ------------------------------------------------------------------ no ar
//
// A única coisa do sistema que olha para posição ABERTA. Tudo o mais conta
// trade fechada, de propósito: resultado flutuante muda a cada tick e não é
// resultado. Aqui é diferente porque a pergunta é outra -- não "quanto rendeu"
// e sim "a perna está coberta agora".
//
// É o risco que este tracker existe para não ter. Se o Copyator não copiar, ou
// copiar com o tamanho errado, a ponta prop fica nua e isso não aparecia em
// lugar nenhum até a trade fechar.
//
// Nada daqui entra em soma nenhuma. O retrato é substituído a cada ciclo do
// coletor; `seen_at` diz quando, e a tela avisa quando está velho em vez de
// mostrar posição que talvez já tenha fechado.

const STALE_AFTER = 3 * 60 * 1000;   // coletor roda a cada ~5s; 3 min já é abandono

function openPositions(rows, accounts) {
  if (!rows.length) return "";

  const byId = new Map(accounts.map((a) => [a.id, a]));
  const props = rows.filter((p) => byId.get(p.account_id)?.kind === "prop");
  const lives = rows.filter((p) => byId.get(p.account_id)?.kind === "live");

  // A perna live carrega no magic a conta prop que ela hedgeia -- a mesma
  // chave que atribui trade fechada. Aqui ela responde "quem cobre quem".
  const coverOf = (prop) => lives.filter((l) =>
    Number(l.magic ?? 0) % 2 ** 32 === Number(prop.magic_source_part ?? -1));

  const oldest = Math.min(...rows.map((p) => new Date(p.seen_at).getTime()));
  const stale = Date.now() - oldest > STALE_AFTER;

  const card = (p) => {
    const account = byId.get(p.account_id) || {};
    const prop = { ...p, magic_source_part: account.magic_source_part };
    const cover = coverOf(prop);
    const coveredQty = cover.reduce((t, c) => t + Number(c.qty || 0), 0);
    const floating = cover.reduce((t, c) => t + Number(c.floating_pnl || 0), 0);
    const naked = cover.length === 0;

    return `
    <div class="acct" style="${naked ? "border-left:2px solid var(--loss)" : ""}">
      <div style="display:flex;align-items:baseline;gap:10px;
                  border-bottom:2px solid var(--color-divider);padding-bottom:12px">
        <span style="font-family:var(--font-heading);font-weight:800;font-size:22px">${
          esc(accountShort(account.login_or_name, account.label))}</span>
        <span style="font-size:11px;color:var(--color-neutral-700)">${
          esc(p.symbol)} ${esc(p.side)} ${num(p.qty, 0)}</span>
        <span style="margin-left:auto">${naked
          ? `<span class="badge failed">uncovered</span>`
          : `<span class="badge live">hedged</span>`}</span>
      </div>

      ${naked ? `
        <div class="mult-note" style="margin-top:14px">
          No live position carrying this account’s magic. Either the copy has not
          landed yet, or this leg is running naked — the loss on the prop side is
          not being returned anywhere.
        </div>`
      : `
        <div style="display:flex;align-items:flex-end;gap:24px;margin-top:16px;flex-wrap:wrap">
          <div>
            <div class="n ${signClass(floating)}" style="font-family:var(--font-heading);
                 font-weight:800;font-size:32px;line-height:1">${money0(floating)}</div>
            <div style="font-size:10px;letter-spacing:.1em;text-transform:uppercase;
                 color:var(--color-neutral-700);margin-top:6px">hedge, floating now</div>
          </div>
          <div style="padding-bottom:4px">
            <div class="n" style="font-family:var(--font-heading);font-weight:800;
                 font-size:18px">${num(coveredQty, 2)}</div>
            <div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;
                 color:var(--color-neutral-700);margin-top:3px">live size</div>
          </div>
          <div style="padding-bottom:4px">
            <div class="n" style="font-family:var(--font-heading);font-weight:800;
                 font-size:18px">${Number(p.qty) ? num(coveredQty / Number(p.qty), 3) : "—"}</div>
            <div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;
                 color:var(--color-neutral-700);margin-top:3px">multiplier now</div>
          </div>
        </div>
        <div class="n" style="margin-top:12px;font-size:11px;color:var(--color-neutral-600)">
          ${cover.map((c) => `${esc(byId.get(c.account_id)?.login_or_name ?? "?")} ·
            ${esc(c.symbol)} ${esc(c.side)} ${num(c.qty, 2)}`).join(" · ")}
        </div>`}
    </div>`;
  };

  // Perna live sem prop do outro lado tambem e um descasamento, so que do
  // outro sentido: hedge sem nada para hedgear.
  const cobertas = new Set(props.flatMap((p) => {
    const account = byId.get(p.account_id) || {};
    return coverOf({ ...p, magic_source_part: account.magic_source_part }).map((c) => c.id);
  }));
  const soltas = lives.filter((l) => !cobertas.has(l.id));

  return `
    <div class="panel">
      <h2>In the air right now<span class="dim">${
        stale ? "collector has not reported for a while — this may be out of date"
              : "open positions · not counted in any total"}</span></h2>
      <div class="panel-body">
        <div class="accts">${props.map(card).join("")}</div>
        ${soltas.length ? `
        <div class="mult-note" style="margin-top:16px">
          ${soltas.length} live position${soltas.length === 1 ? "" : "s"} with no prop
          leg behind ${soltas.length === 1 ? "it" : "them"}:
          ${soltas.map((l) => `${esc(l.symbol)} ${esc(l.side)} ${num(l.qty, 2)}`).join(" · ")}.
          A hedge with nothing to hedge is an open trade of its own.
        </div>` : ""}
      </div>
    </div>`;
}

// ----------------------------------------------------------------- overview

async function renderOverview() {
  const [todoJournal, monthly, todoProgresso, todoOAr, todasContas, config, firms, sessao] =
    await Promise.all([
      load.journal(), load.monthly(), load.progress(),
      load.openPositions(), load.accounts(), load.settings(), load.firms(), load.tradedToday()]);
  // Filtrado ANTES de qualquer soma: o total do topo precisa fechar com a
  // tabela de baixo. O mapa de máquinas sai sempre da lista COMPLETA de contas.
  const accounts = keepOfMachine(todasContas, state.machine);
  const progress = keepByAccount(todoProgresso, todasContas, state.machine);
  const inTheAir = keepByAccount(todoOAr, todasContas, state.machine);
  const journal = keepChallenges(todoJournal, todoProgresso, todasContas, state.machine);
  const liveAccount = () =>
    accounts.find((a) => a.kind === "live" && a.margin_at) ?? null;
  setTotals(journal);
  state.tradedToday = sessao.filter((r) => r.traded_today || r.open_now).length;
  renderStatus();

  // Só contas que ainda estão valendo: conta encerrada não tem alvo a
  // perseguir, e a conta de avaliação de um challenge que já virou funded
  // cumpriu o papel dela.
  const running = progress.filter((a) =>
    (a.challenge_status == null || ["phase1", "phase2", "passed", "funded"]
      .includes(a.challenge_status)) && isCurrentPhase(a));
  const hojePorConta = new Map(sessao.map((r) => [r.account_id, r]));

  const sum = (f) => journal.reduce((a, c) => a + Number(c[f] || 0), 0);
  const total = sum("total_pnl");
  const cashTotal = sum("cash_pnl");
  const noHedge = sum("no_hedge_pnl");
  const hedge = sum("lost_hedging");
  const cost = sum("cost");
  const payouts = sum("funded_payout");
  const pending = sum("funded_withdrawable");
  const locked = sum("funded_locked");
  const paid = journal.filter((c) => Number(c.funded_payout) > 0).length;
  const spent = Math.abs(cost);
  const gross = payouts + spent;
  const pctS = (v) => (v == null ? "—" : `${Math.round(v)}%`);
  const paidRate = journal.length ? (paid / journal.length) * 100 : null;
  const hedgeDrag = gross ? (Math.abs(hedge) / gross) * 100 : null;
  const roi = spent ? (total / spent) * 100 : null;

  // O ciclo aberto por estágio -- cada dólar aparece UMA vez (ver versão
  // anterior desta tela para o porquê de cada estágio).
  const estagioDe = (c) => c.status !== "failed" ? "noAr"
    : Number(c.funded_payout) > 0 ? "fechado" : "morreu";
  const estagios = { fechado: [], morreu: [], noAr: [] };
  for (const c of journal) estagios[estagioDe(c)].push(c);
  const somaEm = (lista, campo) => lista.reduce((a, c) => a + Number(c[campo] || 0), 0);

  const contasLive = accounts.filter((a) => a.kind === "live" && a.equity != null);
  const naCorretora = somaEm(contasLive, "equity");
  const aporte = Number(config.seed_capital) || 0;
  const emprestado = Number(config.borrowed_capital) || 0;
  const giro = Number(config.working_cash) || 0;
  // Retiradas (0101): o que ele tirou para a vida dele. Não é resultado: sai
  // do patrimônio e do "Yours", o lucro fica igual.
  const tirado = Number(config.draws_total) || 0;
  const patrimonio = aporte + emprestado + cashTotal - tirado;
  const naCarteira = patrimonio - naCorretora;
  const dele = patrimonio - emprestado;
  const livre = dele - giro;
  const deleEhLucro = !tirado && Math.abs(dele - cashTotal) < 0.005;
  const span = monthly.length
    ? `${monthLabel(monthly[0].month)} → ${monthLabel(monthly[monthly.length - 1].month)}`
    : "no month closed yet";

  // ---------------------------------------------------------- curva
  let acc = 0;
  const pts = monthly.map((m) => (acc += Number(m.pnl) || 0));
  const W = 720, H = 168, n = pts.length;
  const mx = Math.max(...pts, 0), mn = Math.min(...pts, 0);
  const sy = (y) => 10 + (H - 14) * (1 - (y - mn) / (mx - mn || 1));
  const sx = (i) => (n === 1 ? (W - 14) / 2 : (i / (n - 1)) * (W - 14));
  const line = pts.map((y, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)} ${sy(y).toFixed(1)}`).join(" ");
  const chart = n ? `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Equity">
      <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--ink)" stop-opacity=".28"/><stop offset="1" stop-color="var(--ink)" stop-opacity="0"/>
      </linearGradient></defs>
      <line x1="0" x2="${W}" y1="${sy(0).toFixed(1)}" y2="${sy(0).toFixed(1)}"/>
      <path class="a" d="${line} L${sx(n - 1).toFixed(1)} ${H} L0 ${H} Z"/>
      <path class="l" id="mLine" d="${line}"/>
      <circle id="mTip" cx="${sx(n - 1).toFixed(1)}" cy="${sy(pts[n - 1]).toFixed(1)}" r="4" fill="var(--ink)"/>
      <circle class="ring" cx="${sx(n - 1).toFixed(1)}" cy="${sy(pts[n - 1]).toFixed(1)}" r="7"/>
    </svg>
    <div class="axl"><span>${esc(monthLabel(monthly[0].month))}</span><span>${esc(monthLabel(monthly[n - 1].month))}</span></div>`
    : `<div class="quiet">no month closed yet</div>`;

  // ---------------------------------------------------------- dinheiro
  const campo = (id, valor, rotulo) => `<label class="cfg">${esc(rotulo)}
    <input class="inp n" id="${id}" type="number" step="0.01" value="${valor}"></label>`;
  const krow = (rotulo, valor, cls = "", nota = "") => `
    <div class="krow ${cls}" ${nota ? `title="${esc(nota)}"` : ""}><span>${esc(rotulo)}</span><b class="n ${signClass(valor)}">${cash(valor)}</b></div>`;

  // ---------------------------------------------------------- contas
  const journalById = new Map(journal.map((c) => [c.id, c]));
  const chOf = (a) => journalById.get(a.challenge_id) || {};
  const statusOf = (a) => a.challenge_status || "phase1";
  const lotOf = (a) => {
    const m = a.hedge_multiplier ?? a.rec_multiplier;
    return m == null ? null : Number(m);
  };
  const accRow = (a) => {
    const st = statusOf(a), lot = lotOf(a), funded = a.phase === "FUNDED";
    const hoje = hojePorConta.get(a.account_id);
    const today = Boolean(hoje && (hoje.traded_today || hoje.open_now));
    const target = Number(a.target_pct) || 0;
    const roomPct = a.max_drawdown ? (Number(a.drawdown_room) / Number(a.max_drawdown)) * 100 : null;
    const bar = funded ? roomPct : target;
    const ch = chOf(a);
    const sub = funded
      ? `Funded · withdrawable ${money0(ch.funded_withdrawable ?? 0)} · room ${money0(a.drawdown_room)}`
      : st === "passed" ? `Passed · awaiting activation`
      : `${statusLabel(st, ch.eval_phases)} · ${money0(a.pnl)} of ${money0(a.profit_target)} · room ${money0(a.drawdown_room)}`;
    const pill = a.blown ? `<span class="lotp off">FAILED</span>`
      : st === "passed" || lot == null ? `<span class="lotp off">WAIT</span>`
      : `<span class="lotp n">${num(lot, 2)}</span>`;
    return `<div class="acc" data-id="${esc(a.short_id)}" data-ch="${a.challenge_id ?? ""}" title="${
      esc(a.plan_name || "")}${a.plan_source === "inferred" ? " · plan deduced from balance" : ""}">
      <span class="ic" style="background:${logoBg(ch.firm)}"><span class="lgi">${logoInner(ch.firm)}</span>${
        today ? '<i title="traded today"></i>' : ""}</span>
      <span class="tx"><b class="n">${esc(a.short_id)} <em>· ${esc(ch.firm || "—")} ${a.account_size ? esc(money0(a.account_size).replace(/,000$/, "k")) : ""}</em></b>
        <span>${esc(sub)}</span>
        ${a.blown ? "" : `<div class="bar"><i class="${st === "passed" ? "a" : "m"}" data-w="${
          Math.round(Math.max(0, Math.min(100, bar ?? 0)))}"></i></div>`}</span>
      ${pill}</div>`;
  };
  const accRows = running.map(accRow).join("") || `<div class="quiet"><b>No accounts running</b>Register one in Setup.</div>`;

  // ---------------------------------------------------------- feed
  const feedRows = state.feed.slice(0, 2).map((ev) => `
    <div class="ev" style="--c:${ev.color}"><span class="ic"></span><span class="tx"><b>${esc(ev.title)}</b></span>${
      ev.amt != null ? `<span class="amt n">${ev.amt > 0 ? "+" : "−"}$${Math.abs(Math.round(ev.amt))}</span>` : ""}<span class="tag">${
      esc(ev.tag)}</span><span class="t">${esc(ev.when)}</span></div>`).join("")
    || `<div class="ev" style="--c:#67E8F9"><span class="ic"></span><span class="tx"><b>collector · ${
      sessao.reduce((a, r) => a + Number(r.trades_today || 0), 0)} fills today · ${inTheAir.length} open</b></span><span class="tag">ok</span><span class="t">${
      new Date().toISOString().slice(11, 16)}</span></div>`;

  const rows = monthly.slice().reverse();
  const peak = Math.max(1, ...rows.map((m) => Math.abs(Number(m.pnl) || 0)));
  const monthRows = rows.map((m) => {
    const pnl = Number(m.pnl) || 0;
    const half = (Math.abs(pnl) / peak) * 50;
    const left = pnl >= 0 ? 50 : 50 - half;
    return `
    <tr>
      <td style="font-weight:600">${esc(monthLabel(m.month))}</td>
      <td style="width:180px;padding-right:20px">
        <div style="height:4px;border-radius:4px;background:rgba(var(--wrgb),.12);position:relative">
          <div style="position:absolute;top:0;bottom:0;left:${left.toFixed(1)}%;width:${half.toFixed(1)}%;border-radius:4px;background:${
            pnl >= 0 ? "var(--mint)" : "var(--coral)"}"></div>
          <div style="position:absolute;top:-3px;bottom:-3px;left:50%;width:1px;background:rgba(var(--wrgb),.4)"></div>
        </div>
      </td>
      <td class="num muted">${m.challenges ?? ""}</td>
      <td class="num">${cash(m.pnl)}</td>
      <td class="num">${cash(m.cost)}</td>
      <td class="num">${cash(m.payouts)}</td>
      <td class="num">${cash(m.hedge_pnl)}</td>
      <td class="num">${cash(m.no_hedge_pnl)}</td>
      <td class="num muted">${cash(m.prop_pnl)}</td>
      <td class="num muted">${cash(m.funded_pending)}</td>
    </tr>`;
  }).join("");

  render(`
    <div class="grid">
      <section class="card hero" id="cHero" style="--i:0">
        <span class="eyebrow">Total P&amp;L · <b>${journal.length} challenges</b> · ${esc(span)}${
          Math.round(total) !== Math.round(cashTotal) ? ` · ${money0(cashTotal)} in cash` : ""}</span>
        <div class="heroN n" id="heroN"><span class="odo" id="heroW"></span><small class="odo" id="heroC"></small></div>
        <span class="delta ${state.tradedToday ? "" : "dim"}" id="heroD">${
          state.tradedToday ? `● ${state.tradedToday} traded today` : "nothing traded yet today"}</span>
        <div class="mrow">
          <div class="mk"><span>Free to use</span><b class="n ${signClass(livre)}" id="kFree">${money0(livre)}</b></div>
          <div class="mk"><span>Withdrawable</span><b class="n">${money0(pending)}</b></div>
          <div class="mk"><span>Hedge</span><b class="n ${signClass(hedge)}">${money0(hedge)}</b></div>
          <div class="mk"><span>Payouts</span><b class="n">${money0(payouts)}</b></div>
          <div class="mk"><span>Costs</span><b class="n ${signClass(cost)}">${money0(cost)}</b></div>
          <div class="mk"><span>Without hedge</span><b class="n ${signClass(noHedge)}">${money0(noHedge)}</b></div>
        </div>
      </section>

      <section class="card chart" id="cChart" style="--i:1">
        <h2>Equity <span>closed months · cumulative</span></h2>
        ${chart}
        <div class="stats">
          <span>Closed cycles <b>${estagios.fechado.length} · ${money0(somaEm(estagios.fechado, "cash_pnl"))}</b></span>
          <span>Blown, never paid <b>${estagios.morreu.length} · ${money0(somaEm(estagios.morreu, "cash_pnl"))}</b></span>
          <span>In flight <b>${estagios.noAr.length} · ${money0(somaEm(estagios.noAr, "cash_pnl"))}</b></span>
          <span>Paid rate <b>${pctS(paidRate)}</b></span><span>Drag <b>${pctS(hedgeDrag)}</b></span><span>ROI <b>${pctS(roi)}</b></span>
        </div>
      </section>

      <section class="card money" id="cMoney" style="--i:2">
        <h2>Your money <span>yours · borrowed · working</span></h2>
        <div class="cfgrow">${campo("set-seed", aporte, "own")}${campo("set-loan", emprestado, "borrowed")}${campo("set-giro", giro, "working")}</div>
        <div>
          ${krow("At the broker · " + (contasLive.length ? contasLive.map((a) => a.label || a.login_or_name).join(", ") : "—"), naCorretora, "", "hedge margin, read live from the broker")}
          ${krow("In your wallet", naCarteira, "", "derived: capital in + result − broker")}
          ${krow("Net worth", patrimonio, "tot", "everything inside the operation today")}
          ${emprestado ? krow("Borrowed", -emprestado, "", "not yours — leaves when you pay it back") : ""}
          ${deleEhLucro
            ? krow("Yours · all of it profit", dele, "tot", "the capital was all borrowed, so everything left over is profit")
            : krow("Yours", dele, "tot", "net worth minus the debt") + (aporte ? krow("Your own capital", -aporte, "", "your own money in — not profit") : "") + krow("Profit", cashTotal, "tot", "what the operation produced")}
          ${tirado ? krow("Taken out for you", -tirado, "", (config.draws || []).map((d) => `${d.occurred_on}  ${cash(d.amount)}${d.note ? "  " + d.note : ""}`).join(" · ")) : ""}
          ${krow("Working cash", -giro, "", giro ? "stays put to keep the operation running" : "fill it in above — without it everything looks free")}
          ${locked ? krow("Locked at the firm", locked, "", "floor and cushion: holds the drawdown, counts in nothing above") : ""}
        </div>
        <div class="free"><div class="t"><span>Can you spend it</span><b>Free to use</b></div><span class="v n odo" id="freeBig"></span></div>
        <div class="cfgrow">
          <label class="cfg">wallets now<input class="inp n" id="set-wallets" type="number" step="0.01" placeholder="${Math.round(naCarteira)}"></label>
          <label class="cfg">took out<input class="inp n" id="set-draw" type="number" step="0.01" placeholder="0"></label>
          <button class="btn" id="saveDraw" type="button">Record</button>
        </div>
        <div class="dim" id="drawHint">Type what the wallets hold and the gap becomes money taken out, or type the amount you took.</div>
      </section>

      <section class="card accounts" id="cAcc" style="--i:3">
        <h2>Accounts <span>tap one · next lot = spent ÷ to blow</span><button class="add" id="goSetup" type="button">+ New</button></h2>
        <div id="accWrap"><span class="ringSel" id="ringSel" aria-hidden="true"></span><div id="accList">${accRows}</div></div>
      </section>

      <section class="card feed" id="cFeed" style="--i:4">
        <h2>Live feed <span>collector</span><span class="cnt n" id="feedCnt">${
          sessao.reduce((a, r) => a + Number(r.trades_today || 0), 0)} fills today</span></h2>
        <div class="fieldbox" id="field"></div>
        <div class="log" id="log">${feedRows}</div>
      </section>

      <section class="card air" id="cAir" style="--i:5">
        <h2>In the air right now <span>open positions · not counted in any total</span></h2>
        ${inTheAir.length ? openPositions(inTheAir, accounts).replace(/^[\s\S]*?<div class="panel-body">/, "").replace(/<\/div>\s*<\/div>\s*$/, "")
          : `<div class="quiet"><b>Flat</b>no position open on any account.</div>`}
      </section>
    </div>

    ${running.length ? `<div class="panel">
      <h2>Live accounts<span class="dim">target · drawdown · today’s multiplier</span></h2>
      <div class="panel-body">${accountProgress(running, liveAccount())}</div>
    </div>` : ""}

    <div class="grid-2">
      <div class="panel">
        <h2>Monthly close<span class="dim">bar reads P&amp;L against the strongest month</span></h2>
        <div class="scroll">
          <table>
            <thead><tr>
              <th style="width:96px">Month</th><th></th>
              <th class="num">Accounts</th><th class="num">P&amp;L</th>
              <th class="num">Cost</th><th class="num">Payouts</th>
              <th class="num">Hedge</th><th class="num">No hedge</th>
              <th class="num">Prop</th><th class="num">Pending</th>
            </tr></thead>
            <tbody>${monthRows || `<tr><td colspan="10">${empty("no data")}</td></tr>`}</tbody>
          </table>
        </div>
      </div>
      <div class="panel">
        <h2>By firm<span class="dim">where it was made and lost</span></h2>
        <div class="panel-body">${journal.length ? firmBreakdown(journal) : empty("no data yet")}</div>
      </div>
    </div>`);

  // os numeros rolam
  const cents = Math.round(Math.abs(total) * 100), w = Math.floor(cents / 100), c = cents % 100;
  odo(document.getElementById("heroW"), `${total < 0 ? "−" : ""}$${w.toLocaleString("en-US")}`);
  odo(document.getElementById("heroC"), `.${String(c).padStart(2, "0")}`);
  odo(document.getElementById("freeBig"), `${livre < 0 ? "−" : ""}$${Math.round(Math.abs(livre)).toLocaleString("en-US")}`);
  requestAnimationFrame(() => {
    document.querySelectorAll("#accList .bar i").forEach((i) => { i.style.width = i.dataset.w + "%"; });
    const l = document.getElementById("mLine");
    if (l && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const L = l.getTotalLength(); l.style.strokeDasharray = L; l.style.strokeDashoffset = L;
      requestAnimationFrame(() => { l.style.transition = "stroke-dashoffset 1.6s cubic-bezier(.2,.8,.2,1)"; l.style.strokeDashoffset = 0; });
    }
  });
  // o quadro vivo: as contas em jogo sao os morros, a live e o vale
  mountField(document.getElementById("field"), {
    nodes: running.map((a) => ({ id: a.short_id, status: a.blown ? "failed" : statusOf(a), label: a.short_id })),
    hubLabel: (liveAccount()?.label || liveAccount()?.login_or_name || "live") + " · live",
  });

  document.getElementById("goSetup").onclick = () => go("config");
  // Retirada: ou ele diz quanto tirou, ou diz quanto as carteiras têm e a
  // diferença contra o "In your wallet" vira a retirada. Grava só no botão.
  const wallets = document.getElementById("set-wallets");
  const draw = document.getElementById("set-draw");
  const hint = document.getElementById("drawHint");
  wallets.oninput = () => {
    const v = Number(wallets.value);
    if (!wallets.value || !Number.isFinite(v)) return;
    draw.value = (Math.round((naCarteira - v) * 100) / 100).toFixed(2);
    hint.innerHTML = Number(draw.value) >= 0
      ? `${cash(Number(draw.value))} left the operation for you.`
      : `${cash(-Number(draw.value))} more than the tracker expects: money from outside came in.`;
  };
  document.getElementById("saveDraw").onclick = async () => {
    const v = Number(draw.value);
    if (!draw.value || !Number.isFinite(v) || v === 0) { toast("Type an amount"); return; }
    try {
      await save.addDraw({ amount: v, note: wallets.value ? `wallets held ${wallets.value}` : null });
      toast(`Recorded ${cash(v)} taken out`);
      renderOverview();
    } catch (err) {
      toast(`Error: ${err.message}`);
    }
  };
  document.getElementById("accList").onclick = (e) => {
    const row = e.target.closest(".acc"); if (!row || !row.dataset.ch) return;
    openChallenge(Number(row.dataset.ch), journal, firms, progress);
  };
  // Os tres campos do quadro. Salvam no blur e so quando o numero MUDOU.
  for (const [id, campoNome, antes] of [["set-seed", "seed_capital", aporte],
                                        ["set-loan", "borrowed_capital", emprestado],
                                        ["set-giro", "working_cash", giro]]) {
    const input = document.getElementById(id);
    input.onblur = async () => {
      const valor = Number(input.value);
      if (!Number.isFinite(valor) || valor === antes) return;
      try {
        await save.settings({ [campoNome]: valor });
        renderOverview();
      } catch (err) {
        toast(`Error: ${err.message}`);
      }
    };
    input.onkeydown = (e) => { if (e.key === "Enter") input.blur(); };
  }
}

// --------------------------------------------------------------- challenges

async function renderChallenges() {
  // As contas só são lidas quando há filtro: elas servem só para dizer de que
  // máquina é cada challenge, e sem filtro isso não muda nada na tela.
  const [todos, firms, progressoTodo, contas, sessao, semCusto] = await Promise.all([
    load.journal(), load.firms(), load.progress(),
    load.accounts(), load.tradedToday(),
    load.costPending().catch(() => [])]);
  // Uma linha por pergunta: o mesmo challenge pode dever o custo da avaliacao
  // e o da ativacao da funded.
  const pendencias = semCusto.flatMap((p) => [
    ...(p.cost_pending ? [{ p, kind: "cost" }] : []),
    ...(p.activation_cost_due ? [{ p, kind: "activation" }] : []),
  ]);
  const progress = keepByAccount(progressoTodo, contas, state.machine);
  const journal = keepChallenges(todos, progressoTodo, contas, state.machine);
  for (const challenge of journal) {
    const next = nextLiveLot(challenge, progress);
    challenge.next_live_lot = next.lot;
    challenge.next_live_lot_reason = next.reason;
  }
  setTotals(journal);

  // Quem ja operou hoje. Com quatro contas vivas, a pergunta da abertura e
  // "qual eu ja fiz e qual falta", e ela so se respondia abrindo challenge por
  // challenge para olhar a data da ultima trade.
  //
  // A linha junta avaliacao e funded ("0012 / 0007"), mas so a conta da fase
  // corrente marca. Antes valia qualquer conta: a avaliacao da Top One que
  // aprovou de manha pintava a linha da funded ativada a tarde, que ainda tinha
  // a trade do dia pela frente.
  //
  // Posicao ABERTA tambem marca. `trades` so recebe round-trip fechado, entao
  // a conta em que ele acabou de entrar apareceria como "falta fazer" --
  // exatamente o engano que o marcador existe para evitar.
  const sessaoPorConta = new Map(sessao.map((r) => [r.account_id, r]));
  const operadosHoje = new Map();
  for (const p of progressoTodo) {
    const hoje = sessaoPorConta.get(p.account_id);
    if (!p.challenge_id || !isCurrentPhase(p) || !hoje || !(hoje.traded_today || hoje.open_now)) continue;
    const antes = operadosHoje.get(p.challenge_id) || { trades: 0, aberta: false };
    operadosHoje.set(p.challenge_id, {
      trades: antes.trades + Number(hoje.trades_today || 0),
      aberta: antes.aberta || Boolean(hoje.open_now),
    });
  }
  const porqueHoje = (c) => {
    const m = operadosHoje.get(c.id);
    if (!m) return "";
    const fechadas = m.trades
      ? `${m.trades} trade(s) closed in today's session` : "";
    return [fechadas, m.aberta ? "position open right now" : ""]
      .filter(Boolean).join(" · ");
  };

  const months = [...new Set(journal.filter((c) => c.date_open)
    .map((c) => c.date_open.slice(0, 7)))].sort().reverse();

  const { status, firm, month, q } = state.filters;
  const needle = q.trim().toLocaleLowerCase();
  const rows = journal.filter((c) =>
    (!status || c.status === status) &&
    (!firm || c.firm === firm) &&
    (!month || (c.date_open || "").startsWith(month)) &&
    (!needle || `${c.account_ids || ""} ${c.firm || ""} ${c.comments || ""}`
      .toLocaleLowerCase().includes(needle)));

  // Gasto no ciclo: as pernas da live dos challenges em jogo e a data do
  // último saque de cada um. Só os vivos -- conta estourada não tem ciclo.
  const EM_JOGO = ["phase1", "phase2", "passed", "funded"];
  const vivosIds = rows.filter((c) => EM_JOGO.includes(c.status)).map((c) => c.id);
  const [pernas, saques] = await Promise.all([
    load.liveLegsOf(vivosIds).catch(() => []), load.payoutsOf(vivosIds).catch(() => [])]);
  const ultimoSaque = new Map();
  for (const s of saques) {
    if (!ultimoSaque.has(s.challenge_id) || s.occurred_on > ultimoSaque.get(s.challenge_id)) {
      ultimoSaque.set(s.challenge_id, s.occurred_on);
    }
  }
  const pernasDe = new Map();
  for (const t of pernas) {
    const id = t.challenge_phases?.challenge_id;
    if (!pernasDe.has(id)) pernasDe.set(id, []);
    pernasDe.get(id).push(t);
  }
  const contaPorId = new Map(contas.map((a) => [a.id, a]));

  // Onde a conta está, em palavras e numa linha de pedaços: os dias da
  // avaliação, depois um pedaço por ciclo da funded (ciclo = até o saque).
  const ondeEsta = (c) => {
    const p = accountToBlow(c, progress)
      || progress.find((x) => x.challenge_id === c.id && x.phase === PHASE_OF_STATUS[c.status]);
    const conta = p ? contaPorId.get(p.account_id) : null;
    const fezHoje = operadosHoje.has(c.id);
    const plano = p?.rec_schedule || [];
    const feitos = Number(p?.days_traded) || 0;
    const nEval = Math.max(Number(p?.min_trading_days) || 0, 1);
    const saquesFeitos = Number(c.payout_entries) || 0;
    const ciclo = saquesFeitos + 1;
    const out = { texto: statusLabel(c.status, c.eval_phases), sub: "", evalFeitos: nEval,
      evalAgora: 0, ciclosFeitos: 0, cicloAgora: 0, espera: false, hoje: null, stop: null };
    if (c.status === "phase1" || c.status === "phase2") {
      const total = Math.max(feitos + plano.length, nEval);
      const agora = Math.min(fezHoje ? feitos : feitos + 1, total);
      const fase = c.status === "phase2" ? "Phase 2" : "Eval";
      out.texto = plano.length || !p ? `${fase} · trade ${agora} of ${total}` : `${fase} · target hit`;
      out.sub = p?.plan_name || "";
      out.evalFeitos = agora - 1; out.evalAgora = agora; out.nEval = total;
      out.hoje = fezHoje ? "done today" : (Number(p?.rec_today_target) > 0 ? Number(p.rec_today_target) : null);
    } else if (c.status === "passed") {
      out.texto = "Passed · waiting for the funded";
      out.cicloAgora = 1; out.espera = true;
    } else if (c.status === "funded") {
      const est = conta?.rec_stage;
      const exigidos = Number(c.payout_winning_days) || 0;
      const dia = Math.min((Number(c.winning_days) || 0) + (fezHoje ? 0 : 1), exigidos || Infinity);
      const passo = est === "big" ? "big trade" : est === "farm" ? "farm"
        : est === "payout_ready" ? "payout ready" : "";
      out.texto = `Cycle ${ciclo}${passo ? ` · ${passo}` : ""}${
        exigidos && est !== "payout_ready" ? ` · day ${dia} of ${exigidos}` : ""}`;
      out.sub = saquesFeitos ? `${saquesFeitos} payout${saquesFeitos > 1 ? "s" : ""} so far` : "";
      if (conta?.rec_payout_net) out.sub += `${out.sub ? " · " : ""}next ${money0(conta.rec_payout_net)}`;
      out.ciclosFeitos = saquesFeitos; out.cicloAgora = ciclo;
      out.hoje = est === "payout_ready" ? "request it" : fezHoje ? "done today"
        : (Number(p?.rec_today_target) > 0 ? Number(p.rec_today_target) : null);
    }
    out.nEval = out.nEval || nEval;
    if (out.hoje != null && typeof out.hoje === "number") {
      const stop = conta?.rec_stop ?? p?.drawdown_room;
      out.stop = stop != null ? `stop ${money0(stop)}` : null;
    }
    out.pronto = c.status === "funded" && (conta?.rec_stage === "payout_ready" || Number(c.funded_withdrawable) > 0);
    return out;
  };
  const trilho = (o) => {
    const seg = (st, w) => `<i class="${st}" style="flex-grow:${w}"></i>`;
    let h = "";
    // Avaliação já vencida vira um bloco só: o que importa ali são os ciclos.
    if (!o.evalAgora) h += seg("done", 3);
    else for (let i = 1; i <= o.nEval; i++) {
      h += seg(i <= o.evalFeitos ? "done" : i === o.evalAgora ? "now" : "", 1);
    }
    const ciclos = Math.max(o.cicloAgora + 1, 3);
    h += `<b></b>`;
    for (let k = 1; k <= ciclos; k++) {
      h += seg(k <= o.ciclosFeitos ? "done" : k === o.cicloAgora ? (o.espera ? "wait" : "now") : "", 2);
    }
    return `<span class="trk" aria-hidden="true">${h}</span>`;
  };
  // Gasto: custo + hedge (negativos). No ciclo da funded, só o hedge depois
  // do último saque (ou desde a ativação); na avaliação, ciclo = tudo.
  const gastoTotal = (c) => (Number(c.cost) || 0) + (Number(c.lost_hedging) || 0);
  const gastoCiclo = (c) => {
    if (c.status !== "funded") return gastoTotal(c);
    const desde = ultimoSaque.get(c.id);
    return (pernasDe.get(c.id) || [])
      .filter((t) => t.challenge_phases?.phase === "FUNDED" && (!desde || (t.exit_ts || "").slice(0, 10) > desde))
      .reduce((a, t) => a + Math.min(Number(t.net_pnl) || 0, 0) + Math.max(Number(t.net_pnl) || 0, 0), 0);
  };

  const totals = ["cost", "funded_payout", "p1_live", "p2_live", "funded_live",
    "lost_hedging", "cash_pnl", "total_pnl", "eval_prop", "funded_prop",
    "funded_pending", "funded_withdrawable", "funded_locked"].reduce((acc, f) => {
      acc[f] = rows.reduce((a, c) => a + Number(c[f] || 0), 0);
      return acc;
    }, {});

  const options = (list, selected, blank) =>
    `<option value="">${esc(blank)}</option>` +
    list.map((v) => `<option value="${esc(v.value)}" ${v.value === selected ? "selected" : ""}>${esc(v.label)}</option>`).join("");

  // Status como chips e nao select: as opcoes cabem na linha, e ver qual esta
  // ativo sem abrir nada e o que se quer numa barra de filtro.
  const statusChips = [{ value: "", label: "All" }]
    .concat(Object.entries(STATUS_LABEL).map(([value, label]) => ({
      value,
      // "Passed -- awaiting activation" nao cabe num chip; o rotulo longo fica
      // no title e na tabela, onde ha espaco.
      label: value === "passed" ? "Passed" : label,
    })))
    .map((o) => `<button type="button" data-status="${esc(o.value)}"
      aria-pressed="${o.value === status}">${esc(o.label)}</button>`).join("");

  // Uma mesa de etapa unica (Tradeify) nunca tera fase 2. Se nenhuma linha em
  // vista usa duas fases, a coluna some em vez de exibir zeros para sempre.
  const showP2 = rows.some((c) => Number(c.eval_phases) === 2);
  const cols = 9;

  // Resultado da conta da mesa. Em avaliação é só visualização: dinheiro
  // simulado, fora de qualquer soma. Quando a conta vira funded ele passa a
  // valer -- mas o que entra no Total é a coluna Pending, o lucro que ainda
  // não virou payout, para o mesmo dólar não ser contado duas vezes.
  //
  // Linha importada da planilha não tem perna prop gravada: mostra "—", porque
  // zero ali seria um número inventado.
  const propCell = (c, value) => `<td class="num">${
    c.prop_trades ? cash(value) : `<span class="dim">—</span>`}</td>`;

  // Alvo e dias cumpridos, e o melhor dia acima do teto: a avaliação não passa
  // sem mais um dia. Na tela ela parecia uma fase 1 qualquer.
  const consistencyHold = (c) => {
    if (!["phase1", "phase2"].includes(c.status)) return null;
    const p = accountToBlow(c, progress);
    if (!p || p.target_left == null || Number(p.target_left) > 0 || Number(p.days_left)
        || p.consistency_pct == null
        || Number(p.best_day_pct) <= Number(p.consistency_pct) + CONSISTENCY_SLACK_PCT) return null;
    const falta = Number(p.best_day) / (Number(p.consistency_pct) / 100) - Number(p.pnl);
    return `Target hit, but the best day is ${num(p.best_day_pct, 1)}% of the profit and `
      + `the plan allows ${num(p.consistency_pct, 0)}%: at least ${money0(falta)} more, `
      + "on another day. The Plan tab has the target.";
  };

  const roomOf = (c) => accountToBlow(c, progress)?.drawdown_room ?? null;
  const roomCell = (c) => {
    const room = roomOf(c);
    return `<td class="num muted">${room == null
      ? `<span class="dim">—</span>` : money0(room)}</td>`;
  };

  const firmOpts = [{ value: "", label: "—" }]
    .concat(firms.map((f) => ({ value: f.id, label: f.name })));

  // Um valor de perna live so e editavel quando NAO ha trade por tras dele.
  // Com trades pareadas o numero e medido; sobrescreve-lo seria mentir para si
  // mesmo. As linhas importadas da planilha nao tem trade, entao continuam
  // abertas para correcao.
  const liveCell = (c, field, value, trades) => trades > 0
    ? locked(cash(value), `${trades} paired trade(s) — measured, not editable`)
    : cell(value, { id: c.id, field, type: "number", align: true,
                    format: () => cash(value), title: "imported — click to correct" });

  const cashCell = (c, field, value, entries) => field === "payout"
    ? `<td class="num"><button class="btn ghost" title="Open challenge to record payout">${cash(value)} ✎</button></td>`
    : entries > 1
    ? locked(cash(value), `${entries} entries — open the row to edit`)
    : cell(value, { id: c.id, field, type: "number", align: true,
                    format: () => cash(value) });

  // Operada hoje (today-row) leva a barra verde do tracker antigo na celula da
  // conta; o ponto verde das outras tabelas nao cabe aqui.
  const rowHtml = (c, { failedRow = false, hidden = false } = {}) => {
    const o = ondeEsta(c);
    const vivo = EM_JOGO.includes(c.status);
    const hoje = o.hoje == null ? `<span class="dim">—</span>`
      : typeof o.hoje === "number" ? `<b class="bright">+${money0(o.hoje)}</b>`
      : `<span class="${o.hoje === "request it" ? "pos" : "muted"}">${esc(o.hoje)}</span>`;
    return `
    <tr class="clickable${failedRow ? " failed-row" : ""}${
      operadosHoje.has(c.id) ? " today-row" : ""}" data-id="${c.id}"${
      hidden ? " hidden" : ""}>
      <td title="${esc(c.firm || "")}"><span class="lg s" style="background:${logoBg(c.firm)}">${logoInner(c.firm)}</span></td>
      <td title="${esc(porqueHoje(c))}"><strong class="${c.status === "failed" || c.drawdown_blown
        ? "blown" : "bright"}">${esc(c.account_ids || "—")}</strong></td>
      <td class="where">${vivo
        ? `<span class="wt">${esc(o.texto)}${c.drawdown_blown && c.status !== "failed"
            ? ` <span class="badge failed">blown</span>` : ""}${consistencyHold(c)
            ? ` <span class="badge passed" title="${esc(consistencyHold(c))}">consistency</span>` : ""}${
            o.sub ? ` <span class="muted">· ${esc(o.sub)}</span>` : ""}</span>${
          // Aprovada: uma estrela no fim do trilho, no lugar da faixa ambar.
          c.status === "passed"
            ? `<span class="trkrow">${trilho(o)}<svg class="star" viewBox="0 0 24 24" role="img" aria-label="passed"><title>Passed</title><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg></span>`
            : trilho(o)}`
        : badge(c.status, statusLabel(c.status, c.eval_phases))}</td>
      <td class="num">${vivo ? `${hoje}${o.stop ? `<div class="muted sm">${esc(o.stop)}</div>` : ""}` : `<span class="dim">—</span>`}</td>
      <td class="num mult" title="${esc(c.next_live_lot_reason)}">${c.next_live_lot == null || !vivo
        ? `<span class="dim">—</span>` : `<b>×${num(c.next_live_lot, 2)}</b>`}</td>
      <td class="num" title="how much this account can still lose before it breaches">${
        vivo && roomOf(c) != null ? `<b>${money0(roomOf(c))}</b>` : `<span class="dim">—</span>`}</td>
      <td class="num" title="cycle: the hedge since the last payout (since activation before the first; the whole evaluation before that) · overall: purchase + every live leg">${
        vivo ? `${cash(gastoCiclo(c))}<div class="muted sm">${money(gastoTotal(c))} overall</div>`
             : cash(gastoTotal(c))}</td>
      <td class="num" title="${esc(cashWhy(c))}"><strong>${cash(c.total_pnl)}</strong></td>
      <td class="num">${c.status === "funded"
        ? `<button class="btn${o.pronto ? "" : " ghost"}" type="button" data-payout="${c.id}">Log payout</button>`
        : ""}</td>
    </tr>`;
  };

  // Conta estourada é histórico: não tem mais o que acompanhar, e empurrava
  // as vivas para baixo -- na tela real eram 6 de 11 linhas. Ela sai da frente
  // numa linha só, com o subtotal de cada coluna, e continua no Total do
  // rodapé: esconder não é tirar da conta. Com o filtro Failed ligado a pessoa
  // pediu para vê-las, e aí elas voltam a ser linhas normais.
  const collapseFailed = status !== "failed";
  const failedRows = collapseFailed ? rows.filter((c) => c.status === "failed") : [];
  const liveRows = collapseFailed ? rows.filter((c) => c.status !== "failed") : rows;
  const failedOpen = Boolean(state.failedOpen);
  const failedSum = (f) => failedRows.reduce((a, c) => a + Number(c[f] || 0), 0);
  const failedSummary = !failedRows.length ? "" : `
    <tr class="failed-sum" data-failed-toggle tabindex="0" role="button"
        aria-expanded="${failedOpen}"
        title="Blown accounts, folded. They still count in Total.">
      <td colspan="6"><span class="chev" aria-hidden="true">›</span><span
        class="failed-label">${failedRows.length} failed</span></td>
      <td class="num">${cash(failedSum("cost") + failedSum("lost_hedging"))}</td>
      <td class="num"><strong>${cash(failedSum("total_pnl"))}</strong></td>
      <td></td>
    </tr>`;
  const body = liveRows.map((c) => rowHtml(c)).join("") + failedSummary
    + failedRows.map((c) => rowHtml(c, { failedRow: true, hidden: !failedOpen })).join("");

  render(`
    <div class="tool">
      <h2>Challenges</h2>
      <span class="hint">the journal · ${journal.length} rows, filtered down to what
        you are looking at</span>
      <span class="right">
        <input class="inp n" id="f-q" type="search" placeholder="account, firm or note"
               value="${esc(q)}" style="min-width:180px">
        <select class="inp" id="f-firm">${options(
          firms.map((f) => ({ value: f.name, label: f.name })), firm, "All firms")}</select>
        <select class="inp" id="f-month">${options(
          months.map((m) => ({ value: m, label: monthLabel(m) })), month, "All months")}</select>
        <span class="filt">${statusChips}</span>
        <button class="btn ghost" id="export-xlsx" title="Download what is on screen">
          Export .xlsx</button>
        <button class="btn" id="new-challenge">New challenge</button>
      </span>
    </div>
    ${pendencias.length ? `
    <div class="panel costq">
      <h2>What did you pay? <span class="dim">the collector filled these in on its own — confirm
        the cost and it leaves this list</span></h2>
      ${pendencias.map(({ p, kind }) => {
        const plano = p.firm_plans || {};
        const fases = p.challenge_phases || [];
        const fase = kind === "activation"
          ? fases.find((f) => f.phase === "FUNDED")
          : fases.find((f) => f.phase !== "FUNDED") || fases[0];
        const conta = fase?.accounts?.login_or_name || `#${p.id}`;
        // A ativacao ja vem com o valor do plano: a pergunta e "foi isso
        // mesmo?", e quase sempre a resposta e so o Enter.
        const sugerido = kind === "activation" ? plano.activation_fee : plano.price;
        return `<div class="cqrow" data-cost-pending="${p.id}" data-kind="${kind}">
          ${firmMark(p.prop_firms?.name)}
          <span class="cqacct"><b>${esc(conta)}</b><span class="muted">${esc(plano.name || "")}${
            plano.account_size ? ` · ${money0(plano.account_size)}` : ""}${kind === "activation"
              ? ` · activation · funded ${day(p.activation_cost_due)}`
              : p.reset_of ? ` · reset · back on ${day(p.date_open)}` : ` · opened ${day(p.date_open)}`}</span></span>
          <input class="inp" type="number" min="0" step="0.01" inputmode="decimal"
                 placeholder="${sugerido ? Number(sugerido).toFixed(2) : "0.00"}"${
                 kind === "activation" && sugerido ? ` value="${Number(sugerido).toFixed(2)}"` : ""}
                 aria-label="What you paid ${kind === "activation" ? "to activate" : "for"} ${esc(conta)}">
          <button class="btn" type="button">Save</button>
        </div>`;
      }).join("")}
    </div>` : ""}
    <div class="lhd"><span class="s count n">${rows.length} of ${journal.length} challenges</span></div>

    <div class="lgr" id="ledger">
      <div class="wrap scroll">
        <table class="dt n">
          <thead><tr>
            <th style="width:44px"></th><th>Acct</th><th>Where it is</th>
            <th class="num">Today</th>
            <th class="num" title="Copyator multiplier per contract for the next operation: spent / room to blow (0.25 after the first payout). Live lot = this × contracts.">Mult</th>
            <th class="num" title="how much this account can still lose before it breaches. What was already withdrawn is discounted.">To blow</th>
            <th class="num" title="cycle / overall: purchase and every live leg">Spent</th>
            <th class="num" title="cost, hedge and payouts received, plus the funded profit still at the firm">Total</th>
            <th></th>
          </tr></thead>
          <tbody>${body || `<tr><td colspan="${cols}">${empty("no challenges match these filters")}</td></tr>`}</tbody>
          <tfoot><tr style="font-weight:640">
            <td colspan="6">Total</td>
            <td class="num">${cash(totals.cost + totals.lost_hedging)}</td>
            <td class="num">${cash(totals.total_pnl)}</td>
            <td></td>
          </tr></tfoot>
        </table>
      </div>
    </div>`);

  wireEditables(view, saveChallengeField);
  placeBand();

  // Custo da conta cadastrada pelo coletor. O lançamento vem antes da baixa da
  // pendência: se a segunda escrita falhar, a linha continua aqui e o valor já
  // gravado aparece no ledger -- melhor que a pergunta sumir sem custo nenhum.
  view.querySelectorAll("[data-cost-pending]").forEach((linha) => {
    const id = Number(linha.dataset.costPending);
    const ativacao = linha.dataset.kind === "activation";
    const campo = linha.querySelector("input");
    const botao = linha.querySelector("button");
    const gravar = async () => {
      const valor = Number(campo.value);
      if (!campo.value.trim() || !Number.isFinite(valor) || valor <= 0) {
        campo.focus();
        return toast("Type what you paid for this account");
      }
      const pendente = semCusto.find((p) => p.id === id);
      botao.disabled = true;
      try {
        await guard(async () => {
          await save.createCashEvent({
            challenge_id: id,
            kind: "cost",
            amount: signedCash("cost", valor),
            occurred_on: (ativacao ? pendente?.activation_cost_due : pendente?.date_open)
              || new Date().toISOString().slice(0, 10),
            source: "manual",
            // Tentativa aberta pelo coletor num reset (0088): a nota diz isso
            // no livro-caixa da contabilidade.
            ...(!ativacao && pendente?.reset_of ? { ref: "reset" } : {}),
          }, { activation: ativacao });
          await save.challenge(id, ativacao ? { activation_cost_due: null } : { cost_pending: false });
        }, ativacao ? "Activation saved" : "Cost saved");
        renderChallenges();
      } catch {
        botao.disabled = false;
      }
    };
    botao.onclick = gravar;
    campo.onkeydown = (e) => { if (e.key === "Enter") gravar(); };
  });

  for (const [id, key] of [["f-firm", "firm"], ["f-month", "month"]]) {
    document.getElementById(id).onchange = (e) => {
      state.filters[key] = e.target.value;
      renderChallenges();
    };
  }
  view.querySelectorAll("[data-status]").forEach((b) => {
    b.onclick = () => {
      state.filters.status = b.dataset.status;
      renderChallenges();
    };
  });
  // Redesenha a cada tecla, mas devolve o cursor: sem isto a busca perde o
  // foco na primeira letra e a pessoa digita uma letra por clique.
  const search = document.getElementById("f-q");
  search.oninput = () => {
    state.filters.q = search.value;
    renderChallenges();
    const again = document.getElementById("f-q");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  };
  document.getElementById("new-challenge").onclick = () => openChallengeEditor(null, firms);

  // Exporta o que está em vista, com o filtro registrado no cabeçalho: um
  // arquivo com 3 das 296 linhas e nada dizendo o porquê vira número sem
  // procedência daqui a um mês.
  const exportBtn = document.getElementById("export-xlsx");
  exportBtn.onclick = async () => {
    if (!rows.length) return toast("Nothing to export");
    const label = exportBtn.textContent;
    exportBtn.disabled = true;
    exportBtn.textContent = "Building…";
    try {
      await exportChallenges(rows.map((c) => ({ ...c, to_blow: roomOf(c) })),
        { filters: state.filters, statusLabel, showP2 });
      toast(`${rows.length} rows exported`);
    } catch (err) {
      toast(`Error: ${err.message}`);
    } finally {
      exportBtn.disabled = false;
      exportBtn.textContent = label;
    }
  };
  // Abre e fecha sem ir ao banco nem redesenhar: as linhas já estão na
  // página, só escondidas. Redesenhar refaria a consulta a cada clique.
  const failedToggle = view.querySelector("[data-failed-toggle]");
  if (failedToggle) {
    const flip = () => {
      state.failedOpen = !state.failedOpen;
      failedToggle.setAttribute("aria-expanded", String(state.failedOpen));
      view.querySelectorAll("tr.failed-row").forEach((tr) => { tr.hidden = !state.failedOpen; });
    };
    failedToggle.onclick = flip;
    failedToggle.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); }
    };
  }
  view.querySelectorAll("tr.clickable").forEach((tr) => {
    tr.onclick = () => openChallenge(Number(tr.dataset.id), journal, firms, progress);
  });
}

// A faixa ambar da linha aprovada corre de uma borda da tela a outra: o CSS
// precisa saber onde a tabela esta. Mede de novo a cada redesenho e resize.
function placeBand() {
  const led = document.getElementById("ledger");
  const t = led && led.querySelector("table");
  if (!t) return;
  led.style.setProperty("--outL", t.getBoundingClientRect().left + "px");
  led.style.setProperty("--vw", document.documentElement.clientWidth + "px");
}
addEventListener("resize", placeBand);

/**
 * Grava uma célula editada da tabela.
 *
 * Cada campo mora num lugar diferente do banco -- custo e payout são
 * lançamentos, o multiplicador é por fase, o resto é do challenge -- então a
 * escrita é despachada por campo em vez de um update genérico.
 */
async function saveChallengeField(field, id, raw) {
  const challengeId = Number(id);
  const number = () => (raw === "" ? null : Number(raw));

  await guard(async () => {
    if (field === "cost" || field === "payout") {
      const kind = field === "cost" ? "cost" : "payout";
      // Custo sai, payout entra: o sinal vem do tipo, nao do que foi digitado.
      const amount = signedCash(kind, raw) ?? 0;
      const existing = await load.cashEventId(challengeId, kind);
      return save.setCashTotal(challengeId, kind, amount, existing);
    }

    if (field === "multipliers") {
      // "0.05 / 0.1 / 0.2" na ordem das fases, como a planilha escreve.
      const parts = String(raw).split("/").map((x) => x.trim()).filter(Boolean);
      const phases = ["P1", "P2", "FUNDED"];
      for (let i = 0; i < phases.length; i += 1) {
        const value = parts[i] === undefined ? null : Number(parts[i]);
        if (parts[i] !== undefined && Number.isNaN(value)) continue;
        await save.phaseByChallenge(challengeId, phases[i], { multiplier: value });
      }
      return null;
    }

    const patch = {};
    if (field === "firm_id") patch.firm_id = raw ? Number(raw) : null;
    else if (field === "date_open") patch.date_open = raw || null;
    else if (field === "comments") patch.comments = raw || null;
    else if (field.startsWith("import_")) patch[field] = number();
    else patch[field] = raw;
    return save.challenge(challengeId, patch);
  }, "Saved");

  renderChallenges();
}

// ------------------------------------------------- detalhe de um challenge

async function openChallenge(id, journal, firms, progress = []) {
  const c = journal.find((x) => x.id === id);
  if (!c) return;

  // A folha abre na hora, com a massa carregando; os dados chegam em seguida.
  modal.innerHTML = loader("sm");
  showModal("side");
  const [phases, cashEvents] = await Promise.all([load.phases(id), load.cashEvents(id)]);
  const trades = await load.tradesForPhases(phases.map((p) => p.id));
  const links = await load.linksForTrades(trades.map((t) => t.id));

  const byId = new Map(trades.map((t) => [t.id, t]));

  // Para onde um trade pode ser movido dentro deste challenge. "solto" tira da
  // fase: ele reaparece em Unassigned, e de la vai para qualquer challenge --
  // e por isso que remover aqui nao perde nada.
  const phaseOptions = [{ value: "", label: "— loose —" }].concat(
    phases.map((p) => ({ value: p.id, label: phaseLabel(p.phase, c.eval_phases) })));

  // O resultado e medido pela plataforma; editar marca a coluna e o coletor
  // para de sobrescrever aquele trade. A marca aparece como ✎ ao lado.
  const pnlCell = (t) => cell(t.net_pnl, {
    id: t.id, field: "trade:net_pnl", type: "number", align: true,
    title: "measured — editing stops the collector from overwriting this value",
    format: () => `${cash(t.net_pnl)}${(t.manual_cols || []).includes("net_pnl") ? " ✎" : ""}`,
  });

  const phaseCell = (t) => cell(t.phase_id, {
    id: t.id, field: "trade:phase_id", type: "select", options: phaseOptions,
    format: () => `<span class="muted">${esc(
      phaseOptions.find((o) => String(o.value) === String(t.phase_id))?.label ?? "—")}</span>`,
  });

  // Uma linha por POSICAO, nao por perna. O NinjaTrader grava um trade por
  // contrato quando a saida sai em fills separados: o estouro da 0035 (2 GC)
  // virou -1.014,60 e -1.034,60, e so uma perna tinha o par com a Plexy. A
  // linha mostrava "GC short 1, -1.014,60" e um NET de -858,76; a outra perna
  // caia em "Unpaired". Pernas da mesma conta, lado, entrada e saida sao a
  // mesma posicao.
  const posKey = (t) => `${t.account_id}|${t.side}|${t.entry_ts}|${t.exit_ts}`;
  const pernas = new Map();
  for (const t of trades) {
    const k = posKey(t);
    if (!pernas.has(k)) pernas.set(k, []);
    pernas.get(k).push(t);
  }
  const grupos = new Map();
  for (const l of links) {
    const prop = byId.get(l.prop_trade_id);
    const live = byId.get(l.live_trade_id);
    if (!prop || !live) continue;
    const k = posKey(prop);
    if (!grupos.has(k)) grupos.set(k, { props: pernas.get(k) || [prop], lives: new Map(), links: [] });
    const g = grupos.get(k);
    g.lives.set(live.id, live);
    g.links.push(l);
  }
  const soma = (xs, f) => xs.reduce((s, t) => s + Number(t[f] || 0), 0);
  const pairRows = [...grupos.values()].map((g) => {
    const prop = g.props[0];
    const lives = [...g.lives.values()];
    const live = lives[0];
    const propPnl = soma(g.props, "net_pnl");
    const livePnl = soma(lives, "net_pnl");
    // Uma perna so: a celula continua editavel. Varias: a soma, so leitura --
    // a edicao de uma perna fica em Unassigned/journal.
    const pnl = (xs, total) => (xs.length === 1 ? pnlCell(xs[0])
      : `<td class="num" title="${xs.length} fills: ${xs.map((t) => cash(t.net_pnl)).join(" + ")}">${cash(total)}</td>`);
    const mult = [...new Set(g.links.map((l) => l.observed_multiplier).filter((m) => m != null))];
    return `<tr>
      <td>${stamp(prop.entry_ts)}</td>
      <td>${esc(prop.symbol)} <span class="muted">${esc(prop.side)}</span> ${num(soma(g.props, "qty"), 0)}</td>
      ${pnl(g.props, propPnl)}
      <td>${esc(live.symbol)} <span class="muted">${esc(live.side)}</span> ${num(soma(lives, "qty"), 2)}</td>
      ${pnl(lives, livePnl)}
      <td class="num"><strong>${cash(propPnl + livePnl)}</strong></td>
      <td class="num muted">${mult.length ? mult.join(" / ") : "—"}</td>
      <td>${badge("closed", g.links[0].link_method)}</td>
      <td><button class="btn ghost danger" data-unlink="${g.links.map((l) => l.id).join(",")}">Unlink</button></td>
    </tr>`;
  }).join("");

  const linked = new Set(links.flatMap((l) => [l.prop_trade_id, l.live_trade_id]));
  for (const g of grupos.values()) for (const t of g.props) linked.add(t.id);
  const soloRows = trades.filter((t) => !linked.has(t.id)).map((t) => `
    <tr>
      <td>${stamp(t.entry_ts)}</td>
      <td>${badge(t.accounts?.kind || "prop", t.accounts?.kind === "live" ? "live" : "prop")}</td>
      <td>${esc(t.symbol)} <span class="muted">${esc(t.side)}</span> ${num(t.qty, 2)}</td>
      ${pnlCell(t)}
      ${phaseCell(t)}
    </tr>`).join("");

  const phaseRows = phases.map((p) => `
    <tr>
      <td>${esc(phaseLabel(p.phase, c.eval_phases))}</td>
      <td><strong>${esc(accountShort(p.accounts?.login_or_name || p.account_ref, p.accounts?.label))}</strong>
          <span class="dim">${esc(p.accounts?.login_or_name || p.account_ref || "—")}</span></td>
      <td class="muted">${esc(p.accounts?.platform || "—")}</td>
      <td>${p.started_at ? day(p.started_at) : "—"} → ${p.ended_at ? day(p.ended_at) : "aberta"}</td>
      <td>${p.outcome ? badge("closed", p.outcome) : "—"}</td>
    </tr>`).join("");

  const cashRows = cashEvents.map((e) => `
    <tr>
      <td>${day(e.occurred_on)}</td>
      <td>${esc({ cost: "Cost", payout: "Payout", refund: "Refund" }[e.kind] || e.kind)}</td>
      <td class="num">${cash(e.amount)}</td>
      <td class="num">${e.kind === "payout" && e.gross_amount != null ? cash(e.gross_amount) : "—"}</td>
      <td class="num">${e.kind === "payout" ? cash(e.redeposit_amount || 0) : "—"}</td>
      <td class="muted">${esc(e.source)}</td>
      <td>${e.kind === "payout" ? `<button class="btn ghost" data-edit-payout="${e.id}">Edit</button>` : ""}<button class="btn ghost" data-del-cash="${e.id}">Remove</button></td>
    </tr>`).join("");

  modal.innerHTML = `
    <header>
      <h1>${esc(c.account_ids || "—")} · ${esc(c.firm || "Challenge")} · ${day(c.date_open)}</h1>
      <span class="spacer"></span>
      ${badge(c.status, STATUS_LABEL[c.status] || c.status)}
      ${c.drawdown_blown && c.status !== "failed"
        ? `<span class="badge failed" title="hit the drawdown floor">blown</span>` : ""}
      ${c.status === "failed" || c.drawdown_blown
        ? `<button class="btn ghost" id="reset-account"
             title="the firm gave this account back — start a new attempt on it"
             >Reset account</button>`
        : ""}
      <button class="btn ghost" id="edit-challenge">Edit</button>
      <button class="btn ghost" id="report-challenge">Report</button>
      <button class="btn ghost" id="close-modal">Close</button>
    </header>
    <div class="dbody">
      <div class="cards">
        <div class="card"><div class="label">Total</div>
          <div class="value ${signClass(c.total_pnl)}">${money(c.total_pnl)}</div>
          ${Number(c.funded_withdrawable)
            ? `<div class="sub">${money(c.cash_pnl)} total PnL · ${
                money0(c.funded_withdrawable)} still at the firm</div>`
            : ""}</div>
        <div class="card"><div class="label">Cost</div>
          <div class="value neg">${money(c.cost)}</div></div>
        <div class="card"><div class="label">Payout</div>
          <div class="value pos">${money(c.funded_payout)}</div></div>
        <div class="card"><div class="label">Hedge</div>
          <div class="value ${signClass(c.lost_hedging)}">${money(c.lost_hedging)}</div></div>
        ${(() => {
          const conta = accountToBlow(c, progress);
          if (!conta) return "";
          return `<div class="card"><div class="label">To blow</div>
            <div class="value">${money(conta.drawdown_room)}</div>
            <div class="sub">${conta.drawdown_locked
              ? `floor locked at +${money0(conta.drawdown_lock_at)}`
              : `peak ${money0(conta.peak_eod)} − ${money0(conta.max_drawdown)} drawdown`}</div></div>`;
        })()}
        <div class="card"><div class="label">${
          c.status === "funded" ? "Funded acct" : "Eval acct"}</div>
          <div class="value ${c.prop_trades ? signClass(c.prop_pnl) : "muted"}">${
            c.prop_trades ? money(c.prop_pnl) : "—"}</div>
          <div class="sub">${Number(c.funded_pending)
            ? `${money(c.funded_withdrawable)} withdrawable${
                Number(c.winning_days_left) > 0
                  ? ` · ${c.winning_days}/${Number(c.winning_days)
                      + Number(c.winning_days_left)} winning days`
                  : Number(c.funded_locked) ? ` · ${money0(c.funded_locked)} locked` : ""}`
            : "not counted"}</div></div>
      </div>

      <div class="panel"><h2>Phases</h2><div class="scroll"><table>
        <thead><tr><th>Phase</th><th>Account</th><th>Platform</th><th>Period</th><th>Outcome</th></tr></thead>
        <tbody>${phaseRows || `<tr><td colspan="5">${empty("no phases set")}</td></tr>`}</tbody>
      </table></div></div>

      <div class="panel"><h2>Costs &amp; payouts</h2><div class="scroll"><table>
        <thead><tr><th>Date</th><th>Kind</th><th class="num">Net / amount</th><th class="num">Gross payout</th><th class="num">Plexy redeposit</th><th>Source</th><th></th></tr></thead>
        <tbody>${cashRows || `<tr><td colspan="7">${empty("nothing recorded")}</td></tr>`}</tbody>
      </table></div>
      <form id="payout-form" class="panel-body">
        <h3>Record received payout</h3>
        <div class="row">
          <div class="field"><label for="payout-net">Net received ($)</label><input id="payout-net" type="number" min="0.01" step="0.01" required></div>
          <div class="field"><label for="payout-gross" title="the amount on the firm's payout certificate, before the split — the office issues the invoice on certificate × split; the transfer fee is the rest">Gross withdrawn ($) · certificate</label><input id="payout-gross" type="number" min="0.01" step="0.01" required></div>
          <div class="field"><label for="payout-redeposit">Redeposited to Plexy ($)</label><input id="payout-redeposit" type="number" min="0" step="0.01" value="0" required></div>
          <div class="field"><label for="payout-date">Received on</label><input id="payout-date" type="date" required value="${new Date().toISOString().slice(0, 10)}"></div>
          <div class="field auto"><label>&nbsp;</label><button class="btn" type="submit" id="save-payout">Save payout</button></div>
          <button class="btn ghost" type="button" id="cancel-payout" hidden>Cancel edit</button>
        </div>
        <div class="row">
          <div class="field wide"><label title="the firm's payout certificate (Lucid) or the Rise invoice (Top One) — the office issues the NFS-e from it">Certificate / invoice</label><div id="payout-proof"></div></div>
          <div class="field"><label for="payout-proof-date" title="the date printed on the certificate/invoice — competence of the NFS-e">Certificate date</label><input id="payout-proof-date" type="date"></div>
          <div class="field"><label for="payout-proof-ref">Invoice / certificate no.</label><input id="payout-proof-ref" type="text" placeholder="read from the file"></div>
        </div>
        <p class="muted" id="payout-help">Paste the certificate or invoice and the gross, date and number fill in from it — check them. Without it, gross is suggested from the profit split. Redeposit is a transfer, not additional profit. Plexy balance comes from the collector.</p>
      </form>
      <div class="panel-body row">
        <div class="field"><label>Kind</label><select id="cash-kind">
          <option value="cost">Cost</option>
          <option value="refund">Refund</option></select></div>
        <div class="field"><label>Amount</label><input id="cash-amount" type="number" step="0.01"
          placeholder="105.00" title="the sign comes from the kind — cost goes out, refund comes in"></div>
        <div class="field"><label>Date</label><input id="cash-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="field auto"><label>&nbsp;</label><button class="btn" id="add-cash">Add</button></div>
      </div></div>

      <div class="panel"><h2>Paired trades (prop × live)</h2><div class="scroll"><table>
        <thead><tr>
          <th>Entry</th><th>Prop</th><th class="num">Prop P&amp;L</th>
          <th>Live</th><th class="num">Live P&amp;L</th><th class="num">Net</th>
          <th class="num">Mult.</th><th>Link</th><th></th>
        </tr></thead>
        <tbody>${pairRows || `<tr><td colspan="9">${empty("no pairs yet")}</td></tr>`}</tbody>
      </table></div></div>

      ${soloRows ? `<div class="panel"><h2>Unpaired trades</h2><div class="scroll"><table>
        <thead><tr><th>Entry</th><th>Leg</th><th>Symbol</th><th class="num">P&amp;L</th>
          <th>Phase</th></tr></thead>
        <tbody>${soloRows}</tbody></table></div></div>` : ""}
    </div>`;

  showModal("side");
  const payoutForm = modal.querySelector("#payout-form");
  const payoutNet = modal.querySelector("#payout-net");
  const payoutGross = modal.querySelector("#payout-gross");
  const payoutRedeposit = modal.querySelector("#payout-redeposit");
  const payoutDate = modal.querySelector("#payout-date");
  const payoutButton = modal.querySelector("#save-payout");
  const payoutCancel = modal.querySelector("#cancel-payout");
  let payoutId = null;
  let grossEdited = false;
  let payoutRequestId = crypto.randomUUID();
  const proofDate = modal.querySelector("#payout-proof-date");
  const proofRef = modal.querySelector("#payout-proof-ref");
  // O comprovante colado preenche bruto, data e numero; ele confere e salva.
  const proof = mountProofZone(modal.querySelector("#payout-proof"), {
    pasteTarget: modal,
    onRead: (r) => {
      const bruto = grossFromProof(r, c.split_pct);   // Rise: valor pago ÷ split
      if (bruto != null) {
        payoutGross.value = bruto.toFixed(2);
        grossEdited = true;
      }
      if (r.date) proofDate.value = r.date;
      if (r.ref) proofRef.value = r.ref;
    },
  });
  payoutGross.oninput = () => { grossEdited = true; };
  payoutNet.oninput = () => {
    if (!grossEdited && Number(c.split_pct) > 0) {
      payoutGross.value = payoutNet.value ? (Number(payoutNet.value) * 100 / Number(c.split_pct)).toFixed(2) : "";
    }
  };
  payoutCancel.onclick = () => {
    payoutForm.reset();
    proof.reset();
    payoutId = null;
    grossEdited = false;
    payoutRequestId = crypto.randomUUID();
    payoutButton.textContent = "Save payout";
    payoutCancel.hidden = true;
  };
  modal.querySelectorAll("[data-edit-payout]").forEach((button) => {
    button.onclick = () => {
      const event = cashEvents.find((entry) => String(entry.id) === button.dataset.editPayout);
      payoutId = event.id;
      payoutNet.value = event.amount;
      payoutGross.value = event.gross_amount ?? "";
      grossEdited = event.gross_amount != null;
      if (!grossEdited) payoutNet.oninput();
      payoutRedeposit.value = event.redeposit_amount || 0;
      payoutDate.value = event.occurred_on;
      proofDate.value = event.proof_date || "";
      proofRef.value = event.proof_ref || "";
      proof.attached(event.proof_path);
      payoutButton.textContent = "Update payout";
      payoutCancel.hidden = false;
      payoutNet.focus();
    };
  });
  payoutForm.onsubmit = async (event) => {
    event.preventDefault();
    if (payoutButton.disabled) return;
    // Colou e clicou antes do OCR terminar (~6 s no certificado da Lucid):
    // espera, senao o bruto sugerido e a data vazia iam para a nota.
    // Ate nao haver leitura nenhuma: colar outro durante a espera troca a leitura.
    if (proof.reading) {
      payoutButton.disabled = true;
      toast("Reading the certificate — one moment");
      try { while (proof.reading) await proof.reading; } finally { payoutButton.disabled = false; }
    }
    if (!payoutForm.reportValidity()) return;
    const amount = Number(payoutNet.value);
    const gross = Number(payoutGross.value);
    const redeposit = Number(payoutRedeposit.value);
    if (![amount, gross, redeposit].every(Number.isFinite) || amount <= 0 || gross < amount || redeposit < 0 || redeposit > amount) {
      return toast("Gross must cover net received. Redeposit must be between zero and net received.");
    }
    const nota = netAboveNote(amount, gross, c.split_pct);
    if (nota != null && !confirm(`Net received ${money(amount)} is above certificate × ${num(c.split_pct, 0)}% split = `
        + `${money(nota)}. What lands in the wallet can't exceed that — the transfer fee only takes. `
        + "Enter what actually landed. Save anyway?")) return;
    payoutButton.disabled = true;
    try {
      const row = { challenge_id: id, kind: "payout", amount, gross_amount: gross,
        redeposit_amount: redeposit, occurred_on: payoutDate.value, source: "manual",
        proof_date: proofDate.value || null, proof_ref: proofRef.value.trim() || null };
      if (proof.file) {
        row.proof_path = await save.proofFile(proofFileName(c.firm, c.account_ids, payoutDate.value, proof.file), proof.file);
      }
      if (payoutId) await save.updateCashEvent(payoutId, row);
      else await save.createCashEvent({ ...row, request_id: payoutRequestId });
      toast("Payout saved");
      modal.close();
      await renderChallenges();
    } catch (err) {
      toast(err.code === "23505" ? "This payout was already saved. Reopen the challenge to check it." : `Error: ${err.message}`);
    } finally {
      payoutButton.disabled = false;
    }
  };
  modal.querySelector("#close-modal").onclick = closeModal;
  modal.querySelector("#edit-challenge").onclick = () => {
    modal.close();
    openChallengeEditor(c, firms);
  };
  const resetButton = modal.querySelector("#reset-account");
  if (resetButton) {
    resetButton.onclick = () => {
      modal.close();
      openResetDialog(c, journal, firms);
    };
  }
  // O reporte sai daqui já sabendo qual linha é. Ao fechar, este drill-down
  // volta -- quem reportou não perde o lugar onde estava olhando.
  modal.querySelector("#report-challenge").onclick = () => {
    modal.close();
    openIssueForm({
      area: "challenges",
      targetTable: "challenges",
      targetId: c.id,
      targetLabel: `${c.account_ids || "?"} · ${c.firm || "?"} · ${day(c.date_open)}`,
    }, () => openChallenge(id, journal, firms, progress));
  };
  modal.querySelector("#add-cash").onclick = async () => {
    const kind = modal.querySelector("#cash-kind").value;
    // Pelo tipo do lancamento, nao pelo sinal digitado: um custo entrado como
    // 105 virava +105 e deixava o challenge positivo.
    const amount = signedCash(kind, modal.querySelector("#cash-amount").value);
    if (!amount) return toast("Enter an amount");
    await guard(() => save.createCashEvent({
      challenge_id: id,
      kind,
      amount,
      occurred_on: modal.querySelector("#cash-date").value,
      source: "manual",
    }), "Entry saved");
    modal.close();
    renderChallenges();
  };
  wireEditables(modal, async (field, tradeId, value) => {
    const column = field.split(":")[1];
    const trade = byId.get(Number(tradeId)) || {};

    await guard(() => save.trade(Number(tradeId), column === "phase_id"
      // A fase e atribuicao, nao medicao: o coletor recalcula toda vez, entao
      // sem a marca a escolha voltaria atras sozinha no ciclo seguinte.
      ? manualPatch(trade, { phase_id: value ? Number(value) : null })
      : manualPatch(trade, { [column]: value === "" ? null : Number(value) })), "Saved");

    modal.close();
    renderChallenges();
  });

  // Desfazer o par nao apaga trade nenhuma: as duas continuam no challenge,
  // separadas, e podem ser religadas quando o par certo for identificado.
  modal.querySelectorAll("[data-unlink]").forEach((b) => {
    armDelete(b, "Unlink?", async () => {
      await guard(async () => {
        for (const id of b.dataset.unlink.split(",")) await save.deleteLink(Number(id));
      }, "Unlinked");
      modal.close();
      renderChallenges();
    });
  });

  modal.querySelectorAll("[data-del-cash]").forEach((b) => {
    b.onclick = async () => {
      await guard(() => save.deleteCashEvent(Number(b.dataset.delCash)), "Removed");
      modal.close();
      renderChallenges();
    };
  });
}

// ------------------------------------------------- editor de um challenge

/**
 * Reset da conta estourada.
 *
 * A mesa devolve a MESMA conta, com o mesmo numero, e o painel abre outra
 * tentativa nela. O QUE escrever fica em `reset-account.js`; aqui e a tela e a
 * ORDEM das escritas -- fechar a tentativa velha antes de abrir a nova.
 *
 * A linha crua de `challenges` e lida de novo de proposito: o journal entrega
 * `split_pct` ja resolvido pelo plano e nao entrega `consistency_addon`.
 */
async function openResetDialog(c, journal, firms) {
  const [phases, row] = await Promise.all([load.phases(c.id), load.challengeRow(c.id)]);
  const alvo = currentPhase(phases);
  if (!alvo) return toast("This challenge has no account to reset");
  const conta = alvo.accounts?.login_or_name || alvo.account_ref || "?";
  const maisNova = newerAttempt(await load.phasesOfAccount(alvo.account_id), alvo.id);
  if (maisNova) {
    return toast(`${accountShort(conta)} already has a newer attempt — `
      + `open challenge ${maisNova.challenge_id} to reset that one`);
  }
  const hoje = new Date().toISOString().slice(0, 10);
  const etapas = statusOptions(c.eval_phases)
    .filter((o) => ["phase1", "phase2", "funded"].includes(o.value));

  modal.innerHTML = `
    <header><h1>Reset ${esc(accountShort(conta))}</h1><span class="spacer"></span>
      <button class="btn ghost" id="cancel-reset">Cancel</button></header>
    <div style="padding:16px;max-width:620px">
      <p class="muted" style="margin-top:0;line-height:1.7">
        The firm hands the account back with the <strong class="bright">same number</strong>,
        so the panel opens a new attempt on <strong class="bright">${esc(conta)}</strong>:
        P&amp;L, trading days, best day and drawdown all count from now.
      </p>
      <p class="muted" style="line-height:1.7">
        Nothing is deleted. The trades of the failed attempt stay on this challenge
        (${esc(c.account_ids || "?")} · ${day(c.date_open)}), which keeps showing what it cost.
      </p>
      <p class="muted" style="line-height:1.7">
        Firm gave you a <strong class="bright">new account number</strong> (Tradeify does)?
        Don't use this: the new account registers itself when NinjaTrader sees it and
        asks what you paid. The collector also notices on its own when the same account
        comes back at full balance.
      </p>
      <div class="row">
        <div class="field"><label for="reset-stage">Restart as</label>
          <select id="reset-stage">${etapas.map((o) =>
            `<option value="${o.value}">${esc(o.label)}</option>`).join("")}</select></div>
        <div class="field"><label for="reset-cost">Reset cost ($)</label>
          <input id="reset-cost" type="number" min="0" step="0.01" placeholder="0.00"></div>
        <div class="field"><label for="reset-date">Opened on</label>
          <input id="reset-date" type="date" value="${hoje}"></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" id="do-reset" type="button">Reset account</button></div>
      </div>
      <p class="muted" style="font-size:11px;line-height:1.6">
        The cost is what this attempt has to earn back, and it drives the hedge
        multiplier. Leave it empty when the reset is free. Trades already imported
        stay where they are; the collector can take up to a minute to notice the
        new attempt.
      </p>
    </div>`;

  modal.querySelector("#cancel-reset").onclick = () => {
    modal.close();
    openChallenge(c.id, journal, firms);
  };
  modal.querySelector("#do-reset").onclick = async () => {
    const botao = modal.querySelector("#do-reset");
    botao.disabled = true;
    let plano;
    try {
      plano = planReset(row, phases, {
        at: new Date().toISOString(),
        restartAs: modal.querySelector("#reset-stage").value,
        cost: modal.querySelector("#reset-cost").value,
        date: modal.querySelector("#reset-date").value || hoje,
      });
    } catch (err) {
      botao.disabled = false;
      return toast(err.message);
    }
    let criado = null;
    try {
      await guard(async () => {
        for (const fase of plano.close) await save.phase(fase.id, fase.patch);
        if (plano.challengePatch) await save.challenge(c.id, plano.challengePatch);
        criado = await save.createChallenge(plano.challenge);
        await save.createPhase({ ...plano.phase, challenge_id: criado.id });
        if (plano.cash) await save.createCashEvent({ ...plano.cash, challenge_id: criado.id });
      }, `${accountShort(conta)} reset — new attempt started`);
    } catch {
      // Challenge sem fase nao aparece na tela e ainda prende a conta: desfaz
      // o que entrou antes do erro. O aviso ja saiu no `guard`.
      if (criado) {
        try {
          await save.deleteChallenge(criado.id);
        } catch (falha) {
          toast(`Could not undo challenge ${criado.id}: ${falha.message}`);
        }
      }
      botao.disabled = false;
      return;
    }
    // Conta fora dos livros (0087) continua fora depois do reset. Falha aqui
    // nao desfaz o reset: so avisa.
    try {
      await save.carryExclusion(c.id, criado.id);
    } catch (err) {
      toast(`Reset done, but the books exclusion did not carry over: ${err.message}`);
    }
    modal.close();
    renderChallenges();
  };
  showModal();
}

async function openChallengeEditor(c, firms) {
  const [stats, plans, discovered] = await Promise.all([
    load.accountStats(), load.plans(), load.discovered()]);
  const isNew = !c;

  const firmOptions = firms.map((f) =>
    `<option value="${f.id}" ${c && c.firm === f.name ? "selected" : ""}>${esc(f.name)}</option>`).join("");

  // Status e fases sao regra da MESA: uma mesa de etapa unica nao pode oferecer
  // "Phase 2", nem no seletor de status nem na lista de contas por fase.
  const firmById = new Map(firms.map((f) => [String(f.id), f]));
  const currentFirm = () => firmById.get(modal.querySelector("#c-firm")?.value ?? "");
  const evalPhasesOf = (firm) => Number(firm?.eval_phases ?? c?.eval_phases ?? 2);

  // Tamanho da conta: escolhido aqui, na compra. Alvo, drawdown, dias mínimos e
  // consistência vêm junto — são regra da mesa, não campo para digitar.
  const plansOf = (firm) => plans.filter((pl) => pl.firm_id === Number(firm?.id));

  const planSelect = (firm, selected) => {
    const list = plansOf(firm);
    if (!list.length) return "";
    // Sem o nome do modelo a escolha seria cega: a FundingPips tem
    // "2 Step Standard $50k" e "2 Step Pro $50k" com regras bem diferentes.
    const named = new Set(list.map((pl) => pl.name)).size > 1;
    return `<option value="">— size —</option>` + list.map((pl) =>
      `<option value="${pl.id}" ${pl.id === selected ? "selected" : ""}>${
        esc(named ? `${pl.name} · ${money0(pl.account_size)}`
                  : money0(pl.account_size))}</option>`).join("");
  };

  const planSummary = (planId) => {
    const pl = plans.find((x) => x.id === Number(planId));
    if (!pl) return `<span class="dim">pick a size to load the firm rules</span>`;
    const bits = [];
    if (pl.profit_target) {
      bits.push(`target <b class="bright">${money0(pl.profit_target)}</b>${
        pl.profit_target_p2 ? ` <span class="dim">then</span> <b class="bright">${
          money0(pl.profit_target_p2)}</b>` : ""}`);
    } else {
      bits.push(`<span class="dim">no profit target</span>`);
    }
    bits.push(`drawdown <b class="bright">${money0(pl.max_drawdown)}</b> <span class="dim">${esc(pl.drawdown_type)}</span>`);
    if (pl.daily_loss_limit) bits.push(`daily <b class="bright">${money0(pl.daily_loss_limit)}</b>`);
    if (pl.profit_split) bits.push(`split <b class="bright">${pl.profit_split}%</b>`);
    if (pl.min_trading_days) bits.push(`min days <b class="bright">${pl.min_trading_days}</b>`);
    if (pl.consistency_pct) bits.push(`consistency <b class="bright">${pl.consistency_pct}%</b>`);
    if (Number(pl.buffer_multiplier)) bits.push(`buffer <b class="bright">+${pl.buffer_multiplier}</b>`);
    if (Number(pl.buffer_cash)) bits.push(`buffer <b class="bright">+${money0(pl.buffer_cash)}</b>`);
    const line = bits.join(" <span style='color:var(--color-neutral-400)'>·</span> ");
    return pl.notes
      ? `${line}<div style="color:var(--color-neutral-600);margin-top:5px">${esc(pl.notes)}</div>`
      : line;
  };

  const statusSelect = (evalPhases, selected) =>
    statusOptions(evalPhases).map((o) =>
      `<option value="${o.value}" ${o.value === selected ? "selected" : ""}>${esc(o.label)}</option>`).join("");

  const phases = c ? await load.phases(c.id) : [];
  const phaseOf = (p) => phases.find((x) => x.phase === p);
  const mine = new Set(phases.map((x) => x.account_id));

  // Só contas prop livres. Uma conta já presa a uma fase -- inclusive a de um
  // challenge estourado -- não pode ser reaproveitada: o resultado dela iria
  // para dois challenges ao mesmo tempo. As deste challenge continuam na lista
  // para não sumirem ao editar.
  const available = stats.filter((a) =>
    a.kind === "prop" && a.is_active && (!a.in_use || mine.has(a.account_id)));

  // Contas que o coletor viu na maquina mas que ninguem classificou ainda.
  // NT8 e PERP (Vest) sao sempre prop: a perna live e MT5.
  const registered = new Set(stats.map((a) => `${a.platform}:${a.login_or_name}`));
  const unregistered = discovered.filter((d) =>
    (d.platform === "NT8" || d.platform === "PERP") && !registered.has(`${d.platform}:${d.login_or_name}`));

  // O número inteiro é quase igual entre contas da mesma mesa; o que
  // diferencia são os 4 últimos dígitos e o resultado acumulado.
  const describe = (a) => {
    const bits = [a.short_id, a.platform];
    if (a.trade_count) bits.push(`${money0(a.net_pnl)} · ${a.trade_count}t`);
    else bits.push("no trades");
    return `${bits.join("  ·  ")}   ${a.login_or_name}`;
  };

  const accountOptions = (selected) =>
    `<option value="">— none —</option>` + available.map((a) =>
      `<option value="${a.account_id}" ${a.account_id === selected ? "selected" : ""}>${
        esc(describe(a))}</option>`).join("");

  modal.innerHTML = `
    <header><h1>${isNew ? "New challenge" : "Edit challenge"}</h1>
      <span class="spacer"></span>
      <button class="btn ghost" id="close-modal">Cancel</button></header>
    <div style="padding:16px;max-height:74vh;overflow:auto">
      <div class="row">
        <div class="field"><label>Firm</label><select id="c-firm">
          <option value="">— pick one —</option>${firmOptions}</select></div>
        <div class="field"><label>Opened</label>
          <input id="c-date" type="date" value="${esc(c?.date_open || new Date().toISOString().slice(0, 10))}"></div>
        <div class="field"><label>Status</label><select id="c-status">${
          statusSelect(evalPhasesOf(firms.find((f) => f.name === c?.firm)), c?.status)
        }</select></div>
      </div>
      <div class="row" style="margin-top:12px">
        <div class="field"><label>Account size</label>
          <select id="c-plan">${
            planSelect(firms.find((f) => f.name === c?.firm), c?.plan_id)}</select></div>
        <div class="field"><label>Trader split (%)</label>
          <input id="c-split" type="number" step="0.01" value="${esc(c?.split_pct ?? "")}"></div>
        <!-- Alvo manual so existe para mesa sem plano cadastrado; com plano ele
             seria uma segunda fonte de verdade para o mesmo numero. -->
        <div class="field wide" id="target-field" hidden><label>Profit target</label>
          <input id="c-target" type="number" step="0.01" value="${esc(c?.target ?? "")}"></div>
      </div>
      <div id="plan-summary" style="font-size:11px;color:var(--color-neutral-700);
           margin-top:8px;padding:9px 11px;background:var(--color-neutral-100);
           border:1px solid var(--color-divider)">
        ${planSummary(c?.plan_id)}
      </div>
      <div class="field" style="margin-top:12px"><label>Notes</label>
        <textarea id="c-comments" rows="2">${esc(c?.comments || "")}</textarea></div>

      <div class="panel" style="margin-top:16px"><h2>Accounts per phase</h2><div class="panel-body">
        <p class="muted" style="margin-top:0">
          This link is what makes the live result land on the right challenge.
          Accounts already tied to another challenge are not listed.
        </p>
        ${available.length ? "" : (unregistered.length ? `
          <p class="muted" style="margin:0 0 8px;font-size:10px">
            Found on this PC, not registered yet — pick the one you just bought:
          </p>
          <div class="row" style="margin-bottom:12px;gap:6px">
            ${unregistered.map((d) => `
              <button class="btn ghost" data-claim-one="${esc(d.login_or_name)}"
                      title="${esc(d.login_or_name)}">
                + ${esc(accountShort(d.login_or_name, d.label))}</button>`).join("")}
          </div>` : `
          <p class="neg" style="margin:0 0 12px;font-size:10px">
            Every prop account on this PC is already tied to a challenge. Free one
            up by editing the challenge that holds it.
          </p>`)}
        <div id="phase-fields"></div>
      </div></div>

      <div class="row" style="margin-top:8px">
        <button class="btn" id="save-challenge">Save</button>
        ${isNew ? "" : `<button class="btn danger" id="delete-challenge">Delete</button>`}
      </div>
    </div>`;

  const renderPhaseFields = () => {
    const evalPhases = evalPhasesOf(currentFirm());
    modal.querySelector("#phase-fields").innerHTML = phasesFor(evalPhases).map((p) => `
      <div class="field" style="margin-bottom:10px">
        <label>${esc(phaseLabel(p, evalPhases))}</label>
        <select data-phase="${p}">${accountOptions(phaseOf(p)?.account_id)}</select>
      </div>`).join("");
  };

  showModal();
  renderPhaseFields();

  // Uma conta por vez: registrar todas de uma vez traria as antigas junto, e
  // quem acabou de comprar uma quer aquela.
  modal.querySelectorAll("[data-claim-one]").forEach((btn) => {
    btn.onclick = async () => {
      const d = unregistered.find((x) => x.login_or_name === btn.dataset.claimOne);
      await guard(() => save.createAccount({
        kind: "prop",
        platform: d.platform,
        login_or_name: d.login_or_name,
        label: d.label,
        terminal_hash: d.terminal_hash,
        terminal_path: d.terminal_path,
        magic_source_part: magicSourcePart(d.platform, d.login_or_name),
      }), `${accountShort(d.login_or_name, d.label)} registered`);
      modal.close();
      openChallengeEditor(c, firms);
    };
  });
  modal.querySelector("#close-modal").onclick = () => modal.close();

  const refreshPlanSummary = () => {
    const chosen = modal.querySelector("#c-plan").value;
    modal.querySelector("#plan-summary").innerHTML = planSummary(chosen);
    // Com plano, o alvo vem dele; o campo manual so atrapalharia.
    modal.querySelector("#target-field").hidden = plansOf(currentFirm()).length > 0;
  };
  modal.querySelector("#c-plan").onchange = refreshPlanSummary;
  refreshPlanSummary();

  // Trocar de mesa muda as fases E os tamanhos disponiveis: cada mesa tem os
  // seus. Deixar a lista antiga ofereceria um plano de outra mesa.
  modal.querySelector("#c-firm").onchange = () => {
    const firm = currentFirm();
    const evalPhases = evalPhasesOf(firm);
    const statusEl = modal.querySelector("#c-status");
    statusEl.innerHTML = statusSelect(evalPhases, statusEl.value);
    modal.querySelector("#c-plan").innerHTML = planSelect(firm, null);
    refreshPlanSummary();
    renderPhaseFields();
  };

  modal.querySelector("#save-challenge").onclick = async () => {
    const firmId = modal.querySelector("#c-firm").value;
    const planId = modal.querySelector("#c-plan").value;
    const patch = {
      firm_id: firmId ? Number(firmId) : null,
      plan_id: planId ? Number(planId) : null,
      date_open: modal.querySelector("#c-date").value || null,
      status: modal.querySelector("#c-status").value,
      target: Number(modal.querySelector("#c-target")?.value) || null,
      split_pct: Number(modal.querySelector("#c-split").value) || null,
      comments: modal.querySelector("#c-comments").value || null,
    };

    await guard(async () => {
      const challengeId = isNew
        ? (await save.createChallenge(patch)).id
        : (await save.challenge(c.id, patch), c.id);

      for (const select of modal.querySelectorAll("[data-phase]")) {
        const phase = select.dataset.phase;
        const accountId = select.value ? Number(select.value) : null;
        const existing = phaseOf(phase);
        if (accountId && existing) {
          await save.phase(existing.id, { account_id: accountId });
        } else if (accountId) {
          await save.createPhase({
            challenge_id: challengeId, phase, account_id: accountId, outcome: "active",
          });
        } else if (existing) {
          await save.deletePhase(existing.id);
        }
      }
    }, "Challenge saved");

    modal.close();
    renderChallenges();
  };

  const del = modal.querySelector("#delete-challenge");
  if (del) del.onclick = async () => {
    // Tentativa aberta num reset (0088): excluir desfaz o reset, e o coletor
    // nao a abre de novo enquanto a conta nao voltar a operar.
    const row = await load.challengeRow(c.id).catch(() => null);
    if (row?.reset_of) {
      if (!confirm("This attempt was opened by a reset. Delete it and undo the reset? "
        + "The previous attempt goes back to running on this account, and the collector "
        + "will not open it again unless the account trades and comes back full.")) return;
      const fases = await load.phases(c.id);
      await guard(() => save.undoReset(row, fases), "Reset undone");
    } else {
      if (!confirm("Delete this challenge and its entries?")) return;
      await guard(() => save.deleteChallenge(c.id), "Deleted");
    }
    modal.close();
    renderChallenges();
  };
}

// ------------------------------------------------------------ não atribuídos

async function renderUnassigned() {
  const [todas, journal, contas] = await Promise.all([
    load.unassigned(), load.journal(), state.machine ? load.accounts() : []]);
  const trades = keepByAccount(todas, contas, state.machine);
  const phasesByChallenge = await Promise.all(
    journal.slice(0, 60).map(async (c) => ({ c, phases: await load.phases(c.id) })));
  // A conta vai no fim da opcao: com varios challenges da mesma mesa abertos no
  // mesmo dia, "Tradeify 2026-10-06 · Phase 1" se repetia cinco vezes e nao
  // havia como saber qual era a conta do trade.
  const options = phasesByChallenge.flatMap(({ c, phases }) =>
    phases.map((p) => ({
      id: p.id,
      label: `${c.firm || "?"} ${day(c.date_open)} · ${PHASE_LABEL[p.phase] || p.phase}`
        + ` · ${p.accounts?.login_or_name || p.account_ref || "no account"}`,
    })));

  const rows = trades.map((t) => `
    <tr>
      <td>${stamp(t.exit_ts)}</td>
      <td>${badge(t.account_kind || "prop", t.account_kind || "prop")}</td>
      <td>${esc(t.symbol)} <span class="muted">${esc(t.side)}</span> ${num(t.qty, 2)}</td>
      <td class="num">${cash(t.net_pnl)}</td>
      <td class="muted">${esc(t.comment || "—")}</td>
      <td class="muted">${esc(t.magic ?? "—")}</td>
      <td>
        <select data-trade="${t.id}">
          <option value="">— pick a phase —</option>
          ${options.map((o) => `<option value="${o.id}">${esc(o.label)}</option>`).join("")}
        </select>
      </td>
    </tr>`).join("");

  render(`
    <div class="tool">
      <h2>Unassigned trades</h2>
      <span class="hint">nothing is guessed — the collector only attributes by the
        Copyator magic. What lands here is a manual trade, an old account, one not
        registered yet, or one you took off a challenge.</span>
      <span class="right n" style="color:var(--color-neutral-600);font-size:11px">${
        trades.length} pending</span>
    </div>

    <div class="panel" style="margin-top:0">
      <div class="scroll"><table class="dt n" style="min-width:1000px">
        <thead><tr><th>Exit</th><th>Leg</th><th>Symbol</th><th class="num">P&amp;L</th>
          <th>Comment</th><th>Magic</th><th style="min-width:230px">Assign to</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="7">${empty("nothing pending — all attributed")}</td></tr>`}</tbody>
      </table></div>
    </div>`);

  view.querySelectorAll("[data-trade]").forEach((select) => {
    select.onchange = async () => {
      if (!select.value) return;
      await guard(() => save.assignTrade(Number(select.dataset.trade), Number(select.value)),
        "Trade assigned");
      renderUnassigned();
    };
  });
}

// ------------------------------------------------------------- configuração

async function renderConfig() {
  const [todasContas, stats, todasFontes, firms, plans, progress, saude, token, isAdmin] = await Promise.all([
    load.accounts(), load.accountStats(), load.discovered(), load.firms(),
    load.plans(), load.progress(), load.collectorHealth().catch(() => []),
    load.updateTokenExpiry().catch(() => undefined), load.isAdmin()]);
  // Maquina que nao atualiza, parada ou token perto de vencer: antes nada disso
  // aparecia em lugar nenhum, e duas maquinas ficaram semanas no codigo velho.
  const alertas = collectorAlerts(saude, token, { admin: isAdmin });
  const accounts = keepOfMachine(todasContas, state.machine);
  const discovered = keepOfMachine(todasFontes, state.machine);

  // `claimed` olha TODAS as contas, não só as da máquina em foco: uma fonte já
  // cadastrada na outra máquina continua cadastrada, e oferecê-la de novo aqui
  // criaria a mesma conta duas vezes.
  const claimed = new Set(todasContas.map((a) => `${a.platform}:${a.login_or_name}`));
  const statOf = new Map(stats.map((x) => [x.account_id, x]));
  // Conta estourada: bateu o piso do drawdown ou o challenge foi marcado como
  // perdido. Risco no nome para não precisar ler número nenhum.
  const blown = new Set(progress.filter((x) => x.blown).map((x) => x.account_id));

  // Com uma mesa só, repetir o nome dela em toda opção é ruído -- o tamanho já
  // identifica. Com duas ou mais, "50,000" seria ambíguo e o nome volta.
  const manyFirms = new Set(plans.map((pl) => pl.firm_id)).size > 1;
  const planLabel = (pl) => manyFirms
    ? `${pl.prop_firms?.name ?? ""} ${money0(pl.account_size)}`
    : money0(pl.account_size);

  const firmOpts = [{ value: "", label: "—" }]
    .concat(firms.map((f) => ({ value: f.id, label: f.name })));

  // O onboarding aceita tanto uma conta ja classificada e ainda livre quanto
  // uma fonte que acabou de ser descoberta. Para MT5 o identificador da fonte
  // e o terminal, nao o login digitado depois; por isso a deduplicacao usa o
  // hash do terminal nesse caso.
  const isDiscoveredClaimed = (d) => claimed.has(`${d.platform}:${d.login_or_name}`)
    || (d.platform === "MT5" && accounts.some((a) =>
      a.platform === "MT5" && a.terminal_hash && a.terminal_hash === d.terminal_hash
      && (!d.broker_server || a.broker_server === d.broker_server)));
  const freeRegistered = accounts.filter((a) => {
    const st = statOf.get(a.id);
    return a.kind === "prop" && a.is_active !== false && !st?.in_use;
  });
  const freeDiscovered = discovered.filter((d) => !isDiscoveredClaimed(d));
  // Planos com regras cadastradas viram atalho: é o que a tela da mesa faz --
  // escolher produto e tamanho, e o resto vem junto. Digitar alvo, drawdown e
  // consistência a cada compra foi o que produziu um plano com regra
  // impossível.
  const knownPlans = plans
    .filter((pl) => pl.account_size && pl.profit_target)
    .sort((a, b) => (a.prop_firms?.name || "").localeCompare(b.prop_firms?.name || "")
      || String(a.product || "").localeCompare(String(b.product || ""))
      || Number(a.account_size) - Number(b.account_size));
  const onboardingOptions = [
    ...freeDiscovered.map((d) => ({
      value: `source:${d.id}`,
      platform: d.platform,
      name: d.login_or_name,
      label: `${d.platform} · ${accountShort(d.login_or_name, d.label)} · ${d.label} · found`,
    })),
    ...freeRegistered.map((a) => ({
      value: `account:${a.id}`,
      platform: a.platform,
      name: a.login_or_name,
      label: `${a.platform} · ${accountShort(a.login_or_name, a.label)} · ${a.label || a.login_or_name} · registered`,
    })),
  ];

  const accountRows = accounts.map((a) => {
    const st = statOf.get(a.id);
    // Saldo é medido (o AddOn do NinjaTrader publica a cada 5s). Editável
    // mesmo assim: para a conta que o AddOn não alcança, digitar é o único
    // caminho -- e o `manual_cols` impede o coletor de apagar o que foi
    // digitado. O título da célula avisa que a marca fica.
    const manual = new Set(a.manual_cols || []);
    const mark = (f) => (manual.has(f) ? " ✎" : "");
    return `
    <tr${a.is_active === false ? ` style="opacity:.5"` : ""}>
      <td>${badge(a.kind, a.kind)}${a.is_active === false
        ? ` <span class="badge">archived</span>` : ""}</td>
      <td><strong class="${blown.has(a.id) ? "blown" : "bright"}">${
        esc(accountShort(a.login_or_name, a.label))}</strong></td>
      <td>${esc(a.platform)}</td>
      ${cell(a.login_or_name, { id: a.id, field: "account:login_or_name", type: "text",
        title: "account number/name on the platform — it is what generates the magic",
        format: () => `<span class="${blown.has(a.id) ? "blown" : "muted"}">${
          esc(a.login_or_name)}</span>` })}
      <td class="num">${st && st.trade_count ? cash(st.net_pnl) : `<span class="dim">—</span>`}</td>
      <td class="num muted">${st?.trade_count || "—"}</td>
      ${cell(a.cash_value, { id: a.id, field: "account:cash_value", type: "number", align: true,
        title: "measured by the AddOn — editing stops the collector from overwriting",
        format: () => (a.cash_value != null
          ? `<span class="bright">${money0(a.cash_value)}${mark("cash_value")}</span>`
          : `<span class="dim">—</span>`) })}
      <td>${a.kind === "prop" ? `<select data-plan="${a.id}">
        <option value="">— size —</option>
        ${plans.map((pl) => `<option value="${pl.id}" ${pl.id === a.plan_id ? "selected" : ""}>${
          esc(planLabel(pl))}</option>`).join("")}
      </select>${a.plan_id && a.plan_source === "inferred"
        ? `<div style="font-size:10px;color:var(--color-neutral-600);margin-top:2px">from balance</div>` : ""}`
        : `<span class="dim">—</span>`}</td>
      ${cell(a.label, { id: a.id, field: "account:label", type: "text",
        format: () => `<span class="muted">${esc(a.label || a.terminal_path || "—")}</span>` })}
      <!-- Quem lê esta conta. Escrito pelo coletor no primeiro ciclo em que ele
           a enxerga, e editável porque conta que nenhum coletor alcança (uma
           importada, uma live de corretora) nunca receberia carimbo nenhum. -->
      ${cell(a.machine, { id: a.id, field: "account:machine", type: "text",
        title: "machine whose collector reads this account",
        format: () => `<span class="muted">${a.machine
          ? esc(a.machine) : `<span class="dim">—</span>`}</span>` })}
      ${cell(a.magic_source_part, { id: a.id, field: "account:magic_source_part",
        type: "number", align: true,
        title: "key linking this account to the live hedge — only touch if you know",
        format: () => `<span class="muted">${a.magic_source_part ?? "—"}</span>` })}
      <td class="row" style="gap:6px">
        <button class="btn ghost" data-toggle="${a.id}" data-kind="${a.kind}">
          ${a.kind === "live" ? "prop" : "live"}</button>
        <!-- Trocar de conta live nao pode exigir Delete: a conta antiga carrega
             o historico, e apagar leva as trades junto por cascade. Arquivar
             tira ela do coletor -- que so le is_active -- e das listas de
             escolha, sem encostar em nada gravado. -->
        <button class="btn ghost" data-archive="${a.id}" data-active="${a.is_active !== false}"
          title="${a.is_active === false
            ? "collect this account again"
            : "stop collecting, without deleting the history"}">
          ${a.is_active === false ? "unarchive" : "archive"}</button>
        <button class="btn ghost" data-report-account="${a.id}">Report</button>
        <button class="btn ghost danger" data-del-account="${a.id}"
          data-trades="${st?.trade_count || 0}">Delete</button>
      </td>
    </tr>`;
  }).join("");

  const discoveredRows = discovered.map((d) => {
    return `<tr>
      <td>${esc(d.platform)}</td>
      <td class="muted">${d.machine
        ? esc(d.machine)
        : `<span class="dim" title="found before the collector started stamping the machine">—</span>`}</td>
      <td>${esc(d.label)}</td>
      <td class="muted">${esc(d.login_or_name)}</td>
      <td>${isDiscoveredClaimed(d)
        ? `<span class="muted">registered</span>`
        : `<div class="row">
             ${d.platform === "MT5"
               ? `<input data-login="${d.id}" placeholder="MT5 login" style="width:130px">`
               : ""}
             <button class="btn ghost" data-claim="${d.id}" data-kind="prop">+ prop</button>
             <button class="btn ghost" data-claim="${d.id}" data-kind="live">+ live</button>
           </div>`}</td>
    </tr>`;
  }).join("");

  const firmRows = firms.map((f) => `
    <tr>
      ${cell(f.name, { id: f.id, field: "firm:name", type: "text",
        format: () => `<strong class="bright">${esc(f.name)}</strong>` })}
      ${cell(f.platform, { id: f.id, field: "firm:platform", type: "select",
        options: ["NT8", "MT5", "Tradovate", "PERP", "Other"].map((v) => ({ value: v, label: v })),
        format: () => esc(f.platform) })}
      ${cell(f.eval_phases, { id: f.id, field: "firm:eval_phases", type: "select",
        options: [{ value: 1, label: "1 — straight to funded" },
                  { value: 2, label: "2 — phase 1 + phase 2" }],
        format: () => (Number(f.eval_phases) === 1 ? "1 phase" : "2 phases") })}
      ${cell(f.default_split, { id: f.id, field: "firm:default_split", type: "number", align: true,
        format: () => (f.default_split == null
          ? `<span class="dim">—</span>` : `${num(f.default_split, 0)}%`) })}
      ${cell(f.invoice_name, { id: f.id, field: "firm:invoice_name", type: "text",
        title: "taker name on the NFS-e (Lucid Trading, Top One Futures)",
        format: () => (f.invoice_name ? esc(f.invoice_name) : `<span class="dim">—</span>`) })}
      ${cell(f.invoice_address, { id: f.id, field: "firm:invoice_address", type: "text",
        title: "one line: street, number, suite, district, city, state, ZIP, country",
        format: () => (f.invoice_address
          ? `<span class="muted" style="font-size:11px">${esc(f.invoice_address)}</span>`
          : `<span class="dim" style="font-size:11px">— ask the office</span>`) })}
      ${cell(f.account_pattern, { id: f.id, field: "firm:account_pattern", type: "text",
        title: "regex for the account name. It limits the account selector on "
             + "Register to this firm. With the (?<funded>) and (?<size>) groups, "
             + "the funded account the firm releases also links itself to the "
             + "passed challenge. Without a pattern the selector shows every "
             + "account of the platform, and the panel asks for the link.",
        format: () => (f.account_pattern
          ? `<code class="muted" style="font-size:11px">${esc(f.account_pattern)}</code>`
          : `<span class="dim" title="no pattern: linking the funded account stays manual"
               >— manual</span>`) })}
      ${cell(f.notes, { id: f.id, field: "firm:notes", type: "text",
        format: () => `<span class="muted">${esc(f.notes || "—")}</span>` })}
      <td class="num muted">${plans.filter((pl) => pl.firm_id === f.id).length}</td>
      <td><button class="btn ghost danger" data-del-firm="${f.id}">Delete</button></td>
    </tr>`).join("");

  // O catálogo inteiro numa tabela só, em vez de uma tabela por mesa: é como a
  // planilha mostrava, e comparar tamanhos entre mesas é justamente o que se
  // quer olhar na hora de comprar a próxima conta.
  const planRows = plans.map((pl) => {
    // O mínimo que vale é derivado da consistência quando ela é mais exigente.
    const efetivo = effectiveMinDays(pl.min_trading_days, pl.consistency_pct);
    const nota = daysNote(pl.min_trading_days, pl.consistency_pct);
    return `
    <tr>
      <!-- Qual plano a fila de contas novas usa quando o nome da conta resolve
           mesa e tamanho mas sobra mais de uma linha. Sem marcar nada o palpite
           sai do plano mais usado; marcar aqui trava a escolha. -->
      <td><input type="checkbox" data-plan-preferred="${pl.id}"
           ${pl.is_preferred ? "checked" : ""}
           title="use this plan for new accounts of this firm and size"></td>
      ${cell(pl.firm_id, { id: pl.id, field: "plan:firm_id", type: "select", options: firmOpts,
        format: () => `<span class="muted">${esc(pl.prop_firms?.name || "—")}</span>` })}
      ${cell(pl.name, { id: pl.id, field: "plan:name", type: "text",
        format: () => esc(pl.name || "—") })}
      ${cell(pl.product, { id: pl.id, field: "plan:product", type: "select",
        options: PRODUCTS,
        title: "the firm's product line. It decides which payout policies the funded "
             + "account can choose — the model name is free text and cannot.",
        format: () => (pl.product
          ? `<span class="muted">${esc(pl.product)}</span>`
          : `<span class="dim">—</span>`) })}
      ${cell(pl.account_size, { id: pl.id, field: "plan:account_size", type: "number", align: true,
        format: () => `<strong class="bright">${money0(pl.account_size)}</strong>` })}
      ${cell(pl.profit_target, { id: pl.id, field: "plan:profit_target", type: "number", align: true,
        format: () => money0(pl.profit_target) })}
      ${cell(pl.profit_target_p2, { id: pl.id, field: "plan:profit_target_p2", type: "number", align: true,
        format: () => (pl.profit_target_p2 == null
          ? `<span class="dim">—</span>` : money0(pl.profit_target_p2)) })}
      ${cell(pl.max_drawdown, { id: pl.id, field: "plan:max_drawdown", type: "number", align: true,
        format: () => money0(pl.max_drawdown) })}
      ${cell(pl.drawdown_type, { id: pl.id, field: "plan:drawdown_type", type: "select",
        options: [{ value: "eod", label: "eod" }, { value: "intraday", label: "intraday" },
                  { value: "static", label: "static" }],
        format: () => `<span class="muted">${esc(pl.drawdown_type)}</span>` })}
      ${cell(pl.daily_loss_limit, { id: pl.id, field: "plan:daily_loss_limit", type: "number", align: true,
        format: () => (pl.daily_loss_limit == null
          ? `<span class="dim">—</span>` : money0(pl.daily_loss_limit)) })}
      ${cell(pl.min_trading_days, { id: pl.id, field: "plan:min_trading_days", type: "number", align: true,
        title: nota || "trading days the firm requires",
        format: () => `${pl.min_trading_days || `<span class="dim">—</span>`}${
          nota ? `<div class="sub">${efetivo} apply</div>` : ""}` })}
      ${cell(pl.consistency_pct, { id: pl.id, field: "plan:consistency_pct", type: "number", align: true,
        title: nota || "no single day may exceed this share of total profit",
        format: () => (pl.consistency_pct == null
          ? `<span class="dim">—</span>` : `${num(pl.consistency_pct, 0)}%`) })}
      ${cell(pl.consistency_addon_pct, { id: pl.id, field: "plan:consistency_addon_pct",
        type: "number", align: true,
        title: "consistency cap when the evaluation is bought with the add-on. Empty "
             + "= the firm does not offer one. On Tradeify Select it takes 40% "
             + "to 50%, which is what allows passing in 2 days instead of 3.",
        format: () => (pl.consistency_addon_pct == null
          ? `<span class="dim">—</span>`
          : `${num(pl.consistency_addon_pct, 0)}%<div class="sub">${
              daysForConsistency(pl.consistency_addon_pct)} days</div>`) })}
      ${cell(pl.profit_split, { id: pl.id, field: "plan:profit_split", type: "number", align: true,
        format: () => (pl.profit_split == null
          ? `<span class="dim">—</span>` : `${num(pl.profit_split, 0)}%`) })}
      ${cell(pl.activation_fee, { id: pl.id, field: "plan:activation_fee", type: "number", align: true,
        title: "what the firm charges to activate the funded account after passing. "
             + "Filled in, every activation asks what you paid, starting from this value.",
        format: () => (pl.activation_fee == null
          ? `<span class="dim">—</span>` : money0(pl.activation_fee)) })}
      ${cell(pl.buffer_multiplier, { id: pl.id, field: "plan:buffer_multiplier", type: "number", align: true,
        title: "added to the hedge multiplier (futures)",
        format: () => (Number(pl.buffer_multiplier)
          ? `+${pl.buffer_multiplier}` : `<span class="dim">—</span>`) })}
      ${cell(pl.buffer_cash, { id: pl.id, field: "plan:buffer_cash", type: "number", align: true,
        title: "added to spend before dividing (CFD)",
        format: () => (Number(pl.buffer_cash)
          ? `+${money0(pl.buffer_cash)}` : `<span class="dim">—</span>`) })}
      ${cell(pl.notes, { id: pl.id, field: "plan:notes", type: "text",
        format: () => `<span class="muted">${esc(pl.notes || "—")}</span>` })}
      <td><button class="btn ghost danger" data-del-plan="${pl.id}">Delete</button></td>
    </tr>`;
  }).join("");

  // ------------------------------------------------------- contas novas
  //
  // A fila que responde ao pedido: "maybe it noticed the accounts I buy and
  // just ask me to confirm". Toda fonte livre cujo NOME identifica a mesa
  // entra aqui já resolvida -- mesa, tamanho e plano -- faltando só o que o
  // nome não tem: quanto ele pagou.
  //
  // Conta FUNDED fica de fora. Ela não é compra: a mesa a libera depois de uma
  // aprovação, e `link_funded_accounts` a liga ao challenge que já existe.
  // Oferecê-la aqui criaria um challenge novo e duplicado, com custo que não
  // houve.
  //
  // O recorte de data não é enfeite. Dos 161 Tradeify livres de um dos
  // usuários, 132 são de setembro: o NinjaTrader guarda conta velha no banco
  // local para sempre, e um "adicionar todas" criaria 132 challenges
  // retroativos com custo inventado. Por isso o padrão é só o que apareceu na
  // última semana, e ver o resto é uma escolha explícita.
  const NOVAS_DIAS = 7;
  const limiteNovas = Date.now() - NOVAS_DIAS * 864e5;
  // Quantas contas ja apontam para cada plano. E o que elege o plano quando o
  // tamanho sozinho nao desempata -- ver `identifySource`.
  const usoPorPlano = new Map();
  for (const a of todasContas) {
    if (a.plan_id) usoPorPlano.set(a.plan_id, (usoPorPlano.get(a.plan_id) || 0) + 1);
  }
  const reconhecidas = freeDiscovered
    .map((d) => ({ source: d, id: identifySource(d, firms, plans, usoPorPlano) }))
    .filter((x) => x.id && !x.id.parsed.funded)
    .map((x) => ({ ...x, recente: new Date(x.source.first_seen).getTime() >= limiteNovas }));
  const novas = state.showAllNew ? reconhecidas : reconhecidas.filter((x) => x.recente);
  const escondidas = reconhecidas.length - novas.length;

  const setupTabs = [
    ["new", `New${reconhecidas.filter((x) => x.recente).length
      ? ` · ${reconhecidas.filter((x) => x.recente).length}` : ""}`],
    ["register", "Register"],
    ["accounts", `Accounts · ${accounts.length}`],
    ["found", `Found · ${discovered.length}`],
    ["firms", `Firms · ${firms.length}`],
    ["plans", `Plans · ${plans.length}`],
    ["account", "Sign-in"],
  ];
  const tab = setupTabs.some(([id]) => id === state.setupTab) ? state.setupTab : "register";

  render(`
    <div class="tool">
      <h2>Setup</h2>
      <span class="hint">what the collector cannot find out on its own</span>
      <button class="btn ghost" id="open-pending" style="margin-left:auto">Pending${
        state.pendingSetup ? ` <span class="pill">${state.pendingSetup}</span>` : ""}</button>
      <span class="snav">${setupTabs.map(([id, label]) =>
        `<button type="button" data-setup-tab="${id}" aria-pressed="${id === tab}">${
          esc(label)}</button>`).join("")}</span>
    </div>
    ${alertas.length ? `
    <div class="panel costq">
      <h2>Collectors <span class="dim">machines that stopped updating or reporting</span></h2>
      ${alertas.map((a) => `<div class="cqrow">
        <span class="warn">${esc(a.label)}</span>
        <span class="cqacct"><b>${esc(a.machine || "All machines")}${a.commit
          ? ` <span class="dim">running ${esc(a.commit)}</span>` : ""}${a.since
          ? ` <span class="dim">last cycle ${esc(stamp(a.since))}</span>` : ""}</b>
          <span class="muted">${esc(a.hint)}</span></span>
      </div>`).join("")}
    </div>` : ""}

    <div class="panel" data-setup="new" ${tab === "new" ? "" : "hidden"}>
      <h2>New accounts <span class="dim">recognised by name — confirm and they
        are in</span></h2>
      <div class="panel-body">
        ${!reconhecidas.length ? empty(
            "no unregistered account matches a firm naming pattern")
        : `<p class="muted" style="margin-top:0">
            The name already says the firm, the size and the payout policy.
            Tick what you bought, type what you paid, and confirm — one
            challenge per account. Funded accounts are not listed: the firm
            releases those after a pass, and they link to the challenge that
            already exists.
          </p>
          <div class="row" style="gap:12px;align-items:flex-end;margin-bottom:12px">
            <div class="field" style="margin:0">
              <label>Cost per account</label>
              <input class="inp n" id="new-cost" type="number" step="0.01"
                     placeholder="${(Number(novas.find((x) => x.id.plan?.price)?.id.plan.price) || 119).toFixed(2)}" style="width:130px">
            </div>
            <div class="field" style="margin:0">
              <label>Opened</label>
              <input class="inp" id="new-opened" type="date"
                     value="${new Date().toISOString().slice(0, 10)}">
            </div>
            <button class="btn" id="new-confirm">Add selected</button>
            <span class="muted" id="new-count" style="font-size:12px"></span>
          </div>
          <div class="scroll">
            <table class="dt n">
              <thead><tr>
                <th style="width:34px"><input type="checkbox" id="new-all"></th>
                <th>Account</th><th>Firm</th><th class="num">Size</th>
                <th>Plan</th><th>Found</th><th>Machine</th>
              </tr></thead>
              <tbody>${novas.map(({ source, id }) => `
                <tr>
                  <td><input type="checkbox" data-new="${source.id}"
                       ${id.plan ? "" : "disabled"}
                       ${id.tellsFunded ? "" : `data-new-unsure="1"`}></td>
                  <td><strong class="bright">${esc(source.login_or_name)}</strong>${
                    id.tellsFunded ? "" : ` <span class="badge" title="${esc(
                      `${id.firm.name} gives funded accounts the same kind of name as`
                      + ` evaluations, so this one cannot be told apart. Only tick it`
                      + ` if you actually bought it — a funded account registered here`
                      + ` becomes a duplicate challenge with a cost that never happened.`
                    )}">check</span>`}</td>
                  <td>${esc(id.firm.name)}</td>
                  <td class="num">${money0(id.parsed.size ?? id.plan?.account_size)}</td>
                  <td>${id.candidates.length ? `<select data-new-plan="${source.id}">
                      ${id.candidates.map((pl) => `<option value="${pl.id}" ${
                        pl.id === id.plan?.id ? "selected" : ""}>${
                        esc(pl.name || pl.product || money0(pl.account_size))}</option>`).join("")}
                    </select>${id.why ? `<div style="font-size:10px;color:var(--color-neutral-600);margin-top:2px">${
                      esc(id.why)}</div>` : ""}`
                    : `<span class="blown" title="no plan registered for this firm and size">no plan</span>`}</td>
                  <td class="muted">${day(source.first_seen)}</td>
                  <td class="muted">${esc(source.machine || "—")}</td>
                </tr>`).join("") || `<tr><td colspan="7">${
                  empty("nothing new in the last 7 days")}</td></tr>`}</tbody>
            </table>
          </div>
          ${escondidas ? `<p class="muted" style="font-size:12px;margin-top:12px">
            ${escondidas} older one${escondidas === 1 ? "" : "s"} hidden — the
            platform keeps closed accounts listed forever, and registering them
            now would create back-dated challenges with a cost that never
            happened.
            <button class="btn ghost" id="new-show-all"
                    style="margin-left:8px">Show all</button></p>`
          : state.showAllNew ? `<p class="muted" style="font-size:12px;margin-top:12px">
            <button class="btn ghost" id="new-show-recent">Show only the last
            ${NOVAS_DIAS} days</button></p>` : ""}`}
      </div>
    </div>

    <div class="panel" data-setup="register" ${tab === "register" ? "" : "hidden"}>
      <h2>Register prop account <span class="dim">one step</span></h2>
      <div class="panel-body">
        <p class="muted" style="margin-top:0">
          Select one or more accounts. Every selected account will use the same
          prop firm, model, size, phases, rules, current stage and cost configured
          below. The app creates a separate challenge for each account.
        </p>
        ${knownPlans.length ? `
        <div style="margin-bottom:14px">
          <label style="display:block;margin-bottom:6px">Known plan</label>
          <div id="plan-picker" class="plan-picker"></div>
          <p class="muted" style="margin:6px 0 0;font-size:11px">
            The plan fills firm, size, target, drawdown, rules, split and cost.
            Everything stays editable.</p>
        </div>` : ""}
        <div class="row">
          <div class="field wide"><label>Accounts *</label>
            <button class="btn ghost" id="onboard-open-accounts" type="button"
                    style="width:100%;text-align:left"
                    ${onboardingOptions.length ? "" : "disabled"}>
              ${onboardingOptions.length ? "Select accounts" : "No free accounts"}
            </button>
            <div class="account-picker-summary" id="onboard-account-summary">
              No accounts selected. Open the selector to choose one or more accounts.
            </div>
          </div>
          <div class="field wide" id="onboard-mt5-fields" hidden></div>
          <div class="field"><label>Prop firm *</label>
            <input id="onboard-firm" list="onboard-firms" placeholder="Tradeify">
            <datalist id="onboard-firms">${firms.map((f) =>
              `<option value="${esc(f.name)}">${esc(f.platform)}</option>`).join("")}</datalist>
          </div>
          <div class="field"><label>Model</label>
            <input id="onboard-model" placeholder="2 Step Standard"></div>
          <div class="field"><label>Account size *</label>
            <input id="onboard-size" type="number" min="1" step="0.01" placeholder="50000"></div>
          <div class="field"><label>Evaluation phases *</label><select id="onboard-phases">
            <option value="2">2 — phase 1 + phase 2</option>
            <option value="1">1 — straight to funded</option>
          </select></div>
          <div class="field"><label>Current stage *</label><select id="onboard-status"></select></div>
        </div>

        <div class="row" style="margin-top:12px">
          <div class="field"><label>Phase 1 target</label>
            <input id="onboard-target-p1" type="number" min="0" step="0.01" placeholder="3000"></div>
          <div class="field" id="onboard-p2-field"><label>Phase 2 target</label>
            <input id="onboard-target-p2" type="number" min="0" step="0.01" placeholder="2500"></div>
          <div class="field"><label>Max drawdown *</label>
            <input id="onboard-drawdown" type="number" min="0" step="0.01" placeholder="2000"></div>
          <div class="field"><label>Drawdown type</label><select id="onboard-dd-type">
            <option value="eod">EOD trailing</option>
            <option value="intraday">Intraday trailing</option>
            <option value="static">Static</option>
          </select></div>
          <div class="field"><label>Purchase cost / account</label>
            <input id="onboard-cost" type="number" min="0" step="0.01" placeholder="99"></div>
          <div class="field"><label>Opened</label>
            <input id="onboard-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
          <!-- Do CHALLENGE, não do plano: o add-on é comprado com cada
               avaliação, e o mesmo modelo tem contas com e sem. -->
          <div class="field"><label>Bought with add-on</label>
            <label class="chk"><input id="onboard-addon" type="checkbox"><i></i><span>uses the add-on cap</span></label></div>
        </div>

        <details style="margin-top:12px">
          <summary class="muted" style="cursor:pointer;font-size:10px">More rules</summary>
          <div class="row" style="margin-top:10px">
            <div class="field"><label>Daily loss limit</label>
              <input id="onboard-daily-loss" type="number" min="0" step="0.01"></div>
            <div class="field"><label>Minimum trading days</label>
              <input id="onboard-min-days" type="number" min="0" step="1"></div>
            <div class="field"><label>Consistency (%)</label>
              <input id="onboard-consistency" type="number" min="0" max="100" step="0.01"></div>
            <div class="field"><label>Consistency add-on (%)</label>
              <input id="onboard-consistency-addon" type="number" min="0" max="100" step="0.01"
                     title="cap when the evaluation comes with the add-on. Empty if the firm offers none."></div>
            <div class="field"><label>Payout split (%)</label>
              <input id="onboard-split" type="number" min="0" max="100" step="0.01"></div>
            <div class="field"><label>Futures buffer ×</label>
              <input id="onboard-buffer-mult" type="number" min="0" step="0.0001" placeholder="0.03"></div>
            <div class="field"><label>CFD buffer $</label>
              <input id="onboard-buffer-cash" type="number" min="0" step="0.01"></div>
            <div class="field wide"><label>Notes</label>
              <input id="onboard-notes" placeholder="optional"></div>
          </div>
        </details>

        <div class="row" style="margin-top:12px">
          <div class="field auto"><button class="btn" id="register-prop"
              ${onboardingOptions.length ? "" : "disabled"}>Register and link</button></div>
        </div>
      </div>
    </div>

    <div class="panel" data-setup="accounts" ${tab === "accounts" ? "" : "hidden"}>
      <h2>Registered accounts</h2>
      <div class="scroll"><table>
        <thead><tr><th>Kind</th><th>ID</th><th>Platform</th><th>Account</th>
          <th class="num">P&amp;L</th><th class="num">Trades</th>
          <th class="num">Balance</th><th>Plan</th>
          <th>Terminal</th><th>Machine</th>
          <th class="num">magic_source_part</th><th></th></tr></thead>
        <tbody>${accountRows || `<tr><td colspan="12">${empty("no accounts yet — register one below")}</td></tr>`}</tbody>
      </table></div>
    </div>

    <div class="panel" data-setup="found" ${tab === "found" ? "" : "hidden"}>
      <h2>Found by the collector</h2>
      <div class="panel-body" style="padding-bottom:0">
        <p class="muted" style="margin-top:0">
          Every machine running the collector publishes what it found; you decide which is
          live and which is prop. For MT5 enter the login — the account number only shows
          with the terminal open.
        </p>
      </div>
      <div class="scroll"><table>
        <thead><tr><th>Platform</th><th>Machine</th><th>Terminal</th>
          <th>Identifier</th><th>Classify</th></tr></thead>
        <tbody>${discoveredRows || `<tr><td colspan="5">${empty("run: python -m collector.discovery --push")}</td></tr>`}</tbody>
      </table></div>
    </div>

    <div class="panel" data-setup="firms" ${tab === "firms" ? "" : "hidden"}>
      <h2>Prop firms</h2>
      <div class="scroll"><table>
        <thead><tr><th>Name</th><th>Platform</th><th>Phases</th><th class="num">Split</th><th title="taker name on the NFS-e, as the accounting office registered it">Invoice taker</th><th title="taker address on the NFS-e, one line">Invoice address</th>
          <th title="with it, the funded account links itself to the passed challenge"
            >Account name pattern</th>
          <th>Notes</th><th class="num">Plans</th><th></th></tr></thead>
        <tbody>${firmRows || `<tr><td colspan="8">${empty("no firms yet")}</td></tr>`}</tbody>
      </table></div>
      <div class="panel-body row">
        <div class="field"><label>Name</label><input id="firm-name" placeholder="Tradeify"></div>
        <div class="field"><label>Platform</label><select id="firm-platform">
          <option>NT8</option><option>MT5</option><option>Tradovate</option><option>PERP</option><option>Other</option>
        </select></div>
        <div class="field"><label>Eval phases</label><select id="firm-phases">
          <option value="2">2 — phase 1 + phase 2</option>
          <option value="1">1 — straight to funded</option>
        </select></div>
        <div class="field"><label>Default split (%)</label>
          <input id="firm-split" type="number" step="0.01" placeholder="90"></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" id="add-firm">Add firm</button></div>
      </div>
    </div>

    <div class="panel" data-setup="plans" ${tab === "plans" ? "" : "hidden"}>
      <h2>Plans <span class="dim">${plans.length}</span></h2>
      <div class="panel-body" style="padding-bottom:0">
        <p class="muted" style="margin-top:0">
          The rules per account size. This is what lets the panel know, on its own,
          how far each account is from its target — every cell is editable.
        </p>
      </div>
      <div class="scroll"><table>
        <thead><tr>
          <th style="width:34px" title="default for new accounts of this size">Def.</th>
          <th>Firm</th><th>Model</th>
          <th title="decides which payout policies are available">Product</th>
          <th class="num">Size</th>
          <th class="num">Target</th><th class="num">Target P2</th>
          <th class="num">Drawdown</th><th>DD type</th><th class="num">Daily loss</th>
          <th class="num">Min days</th><th class="num">Consist.</th>
          <th class="num" title="cap with the add-on bought">Add-on</th>
          <th class="num">Split</th>
          <th class="num" title="fee to activate the funded account">Activation</th>
          <th class="num">Buffer &times;</th><th class="num">Buffer $</th>
          <th>Notes</th><th></th></tr></thead>
        <tbody>${planRows || `<tr><td colspan="19">${empty("no plans — add one below")}</td></tr>`}</tbody>
      </table></div>
      <div class="panel-body row">
        <div class="field"><label>Firm</label><select id="plan-firm">${
          firms.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join("")
        }</select></div>
        <div class="field"><label>Model</label><input id="plan-name" placeholder="2 Step Standard"></div>
        <div class="field"><label>Size</label><input id="plan-size" type="number" placeholder="50000"></div>
        <div class="field"><label>Target</label><input id="plan-target" type="number" placeholder="3000"></div>
        <div class="field"><label>Drawdown</label><input id="plan-dd" type="number" placeholder="2000"></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" id="add-plan">Add plan</button></div>
      </div>
    </div>

    <div class="panel" data-setup="account" ${tab === "account" ? "" : "hidden"}>
      <h2>Account<span class="dim">${esc(state.email)}</span></h2>
      <div class="panel-body row">
        <div class="field"><label>New password</label>
          <input id="new-password" type="password" autocomplete="new-password"
                 placeholder="at least 8 characters"></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn ghost" id="change-password">Change</button></div>
        <p class="muted" style="margin:6px 0 0;font-size:9px;width:100%">
          The collector on this PC signs in with these credentials too — after
          changing it here, update TRACKER_PASSWORD in the .env.
        </p>
      </div>
    </div>`);

  wireEditables(view, (field, id, value) => saveSetupField(field, id, value, accounts, plans));

  // Reabrir o aviso na mao. Ele so aparece sozinho quando surge pendencia
  // NOVA -- e quem clicou em "Later" uma vez ficava sem nenhuma porta para
  // voltar, com a resposta pendente e nada na tela oferecendo respondê-la.
  document.getElementById("open-pending").onclick = async () => {
    // Com `try`: um `onclick` async sem ele transforma qualquer erro em nada
    // acontecendo -- foi assim que este botao pareceu morto na primeira vez.
    try {
      const { items, plans, accounts: fresh } = await loadPending();
      state.pendingSetup = items.length;
      renderNav();
      if (!items.length) return toast("Nothing pending");
      openPendingForm(items, plans, fresh, items.map((i) => i.key).sort().join(","));
    } catch (err) {
      console.error("pending:", err);
      toast(`Pending failed: ${err.message}`);
    }
  };

  // Plano padrao da mesa+tamanho. O indice parcial no banco so deixa um por
  // (dono, mesa, tamanho), entao marcar um novo exige desmarcar o antigo
  // ANTES -- senao o banco recusa e a marca fica so na tela.
  view.querySelectorAll("[data-plan-preferred]").forEach((box) => {
    box.onchange = async () => {
      const id = Number(box.dataset.planPreferred);
      const alvo = plans.find((pl) => pl.id === id);
      if (!alvo) return;
      try {
        if (box.checked) {
          const anterior = plans.find((pl) => pl.is_preferred && pl.id !== id
            && pl.firm_id === alvo.firm_id
            && Number(pl.account_size) === Number(alvo.account_size));
          if (anterior) await save.plan(anterior.id, { is_preferred: false });
        }
        await save.plan(id, { is_preferred: box.checked });
        renderConfig();
      } catch (err) {
        box.checked = !box.checked;
        toast(`Failed: ${err.message}`);
      }
    };
  });

  // ------------------------------------------------- fila de contas novas
  const novasCaixas = () => [...view.querySelectorAll("[data-new]")];
  const novasMarcadas = () => novasCaixas().filter((c) => c.checked);
  const contadorNovas = document.getElementById("new-count");
  const atualizaContador = () => {
    if (!contadorNovas) return;
    const n = novasMarcadas().length;
    contadorNovas.textContent = n ? `${n} selected` : "";
  };
  novasCaixas().forEach((c) => { c.onchange = atualizaContador; });

  const marcarTodas = document.getElementById("new-all");
  if (marcarTodas) {
    marcarTodas.onchange = () => {
      // Marcar em bloco so pega o que e seguro: conta sem plano o confirmar
      // recusaria, e mesa que nomeia funded igual a avaliacao exige olho --
      // essas ficam de fora e so entram no clique individual.
      novasCaixas().forEach((c) => {
        if (c.disabled || c.dataset.newUnsure) return;
        c.checked = marcarTodas.checked;
      });
      atualizaContador();
    };
  }
  for (const [id, valor] of [["new-show-all", true], ["new-show-recent", false]]) {
    const b = document.getElementById(id);
    if (b) b.onclick = () => { state.showAllNew = valor; renderConfig(); };
  }

  const confirmarNovas = document.getElementById("new-confirm");
  if (confirmarNovas) {
    confirmarNovas.onclick = async () => {
      const marcadas = novasMarcadas();
      if (!marcadas.length) return toast("Tick at least one account");

      const custo = Number(document.getElementById("new-cost").value);
      const aberto = document.getElementById("new-opened").value
        || new Date().toISOString().slice(0, 10);
      if (!Number.isFinite(custo) || custo <= 0) {
        return toast("Type what you paid per account");
      }

      const porFonte = new Map(reconhecidas.map((x) => [String(x.source.id), x]));
      const pedidos = [];
      for (const caixa of marcadas) {
        const item = porFonte.get(caixa.dataset.new);
        if (!item) continue;
        // O select manda, nao o palpite: ele pode ter trocado o plano na linha.
        const escolhido = view.querySelector(`[data-new-plan="${item.source.id}"]`);
        const planId = Number(escolhido?.value) || item.id.plan?.id;
        const plano = plans.find((pl) => pl.id === planId);
        if (!plano) continue;
        pedidos.push({ source: item.source, firm: item.id.firm, plano });
      }
      if (!pedidos.length) return toast("No account with a plan to use");

      confirmarNovas.disabled = true;
      const criados = [];
      try {
        await guard(async () => {
          for (const { source, firm, plano } of pedidos) {
            const conta = await save.createAccount({
              kind: "prop",
              platform: source.platform,
              login_or_name: source.login_or_name,
              label: source.label,
              terminal_hash: source.terminal_hash,
              terminal_path: source.terminal_path,
              broker_server: source.broker_server,
              machine: source.machine,
              magic_source_part: magicSourcePart(source.platform, source.login_or_name),
              plan_id: plano.id,
              plan_source: "manual",
            });
            criados.push(conta.id);

            const challenge = await save.createChallenge({
              firm_id: firm.id,
              plan_id: plano.id,
              date_open: aberto,
              // Toda conta desta fila e avaliacao: a funded nao entra aqui.
              status: Number(plano.eval_phases) === 2 ? "phase2" : "phase1",
              target: plano.profit_target,
              split_pct: plano.profit_split,
            });
            await save.createPhase({
              challenge_id: challenge.id,
              phase: Number(plano.eval_phases) === 2 ? "P2" : "P1",
              account_id: conta.id,
              started_at: new Date().toISOString(),
              outcome: "active",
            });
            await save.createCashEvent({
              challenge_id: challenge.id,
              kind: "cost",
              amount: signedCash("cost", custo),
              occurred_on: aberto,
              source: "manual",
            });
          }
        }, `${pedidos.length} account${pedidos.length === 1 ? "" : "s"} registered`);
        renderConfig();
      } catch (err) {
        toast(`Failed: ${err.message}`);
        confirmarNovas.disabled = false;
      }
    };
  }

  // A aba so troca a visibilidade: tudo ja esta montado e ligado, entao nao ha
  // consulta nem redesenho aqui.
  view.querySelectorAll("[data-setup-tab]").forEach((b) => {
    b.onclick = () => {
      state.setupTab = b.dataset.setupTab;
      view.querySelectorAll("[data-setup]").forEach((panel) => {
        panel.hidden = panel.dataset.setup !== state.setupTab;
      });
      view.querySelectorAll("[data-setup-tab]").forEach((other) => {
        other.setAttribute("aria-pressed", String(other.dataset.setupTab === state.setupTab));
      });
    };
  });

  const onboardPhases = document.getElementById("onboard-phases");
  const onboardStatus = document.getElementById("onboard-status");
  const onboardAccountSummary = document.getElementById("onboard-account-summary");
  const onboardOpenAccounts = document.getElementById("onboard-open-accounts");
  const onboardMt5Fields = document.getElementById("onboard-mt5-fields");
  const onboardFirm = document.getElementById("onboard-firm");
  const onboardButton = document.getElementById("register-prop");
  const selectedOnboardingValues = new Set();

  // O seletor pergunta o plano na ordem em que a mesa vende -- ver
  // `plan-picker.js`. Aqui fica o que o plano escolhido faz no formulário:
  // preenche tudo, e cada campo continua editável, porque a mesa muda preço e
  // regra sem avisar e o cadastro não pode virar refém do catálogo.
  const addonField = document.getElementById("onboard-addon");
  let chosenPlan = null;

  // O add-on tem preço próprio: soma no custo só quando marcado.
  const syncAddonCost = () => {
    const custo = document.getElementById("onboard-cost");
    const base = Number(chosenPlan?.price) || 0;
    if (!base || !custo) return;
    const extra = Number(chosenPlan.consistency_addon_price) || 0;
    custo.value = addonField?.checked ? base + extra : base;
  };

  const applyPlan = (pl) => {
    chosenPlan = pl;
    // Escreve MESMO vazio. Pular o que o plano nao tem deixava o valor do
    // plano anterior no campo: escolher Tradeify e trocar para Fundingpips
    // salvava o challenge com os 40% de consistencia e o preco da Tradeify.
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value ?? "";
    };
    set("onboard-firm", pl.prop_firms?.name || "");
    set("onboard-model", pl.name || "");
    set("onboard-size", pl.account_size);
    set("onboard-phases", pl.eval_phases || 1);
    set("onboard-target-p1", pl.profit_target);
    set("onboard-target-p2", pl.profit_target_p2);
    set("onboard-drawdown", pl.max_drawdown);
    set("onboard-dd-type", pl.drawdown_type || "eod");
    set("onboard-daily-loss", pl.daily_loss_limit);
    set("onboard-min-days", pl.min_trading_days);
    set("onboard-consistency", pl.consistency_pct);
    set("onboard-consistency-addon", pl.consistency_addon_pct);
    set("onboard-split", pl.profit_split);
    set("onboard-buffer-mult", pl.buffer_multiplier);
    set("onboard-buffer-cash", pl.buffer_cash);
    set("onboard-cost", pl.price);

    // Trocar de tamanho no mesmo produto mantém o upgrade marcado, como na
    // tela da mesa; ir para um plano sem add-on desmarca, senão o challenge
    // sairia com uma regra que o plano não tem.
    if (addonField) {
      addonField.disabled = pl.consistency_addon_pct == null;
      if (addonField.disabled) addonField.checked = false;
      const etiqueta = addonField.parentElement?.querySelector("span");
      if (etiqueta) {
        etiqueta.textContent = pl.consistency_addon_pct == null
          ? "this firm offers none"
          : `${num(pl.consistency_addon_pct, 0)}% · ${
              daysForConsistency(pl.consistency_addon_pct)} days${
              pl.consistency_addon_price ? ` · +${money0(pl.consistency_addon_price)}` : ""}`;
      }
    }
    syncAddonCost();
    toast(`${pl.prop_firms?.name || "?"} ${pl.name || ""} ${money0(pl.account_size)} loaded`);
  };

  const pickerBox = document.getElementById("plan-picker");
  const planPicker = pickerBox
    ? mountPlanPicker(pickerBox, knownPlans, {
        daysFor: daysForConsistency,
        addonChecked: () => Boolean(addonField?.checked),
        onFirm: (name) => {
          pickerFirmName = name;
          pruneForFirm();
        },
        onPlan: applyPlan,
        onAddon: (checked) => {
          if (addonField) addonField.checked = checked;
          syncAddonCost();
        },
      })
    : null;
  // O campo do formulário e o botão do seletor são o mesmo add-on: mexer num
  // tem que aparecer no outro.
  if (addonField) {
    addonField.onchange = () => {
      syncAddonCost();
      planPicker?.redraw();
    };
  }

  const resolveOnboardingAccount = (value) => {
    const [kind, rawId] = (value || "").split(":");
    const id = Number(rawId);
    if (kind === "source") return { value, kind, row: discovered.find((d) => d.id === id) };
    if (kind === "account") return { value, kind, row: accounts.find((a) => a.id === id) };
    return { value, kind: null, row: null };
  };

  const selectedOnboardingAccounts = () => [...selectedOnboardingValues]
    .map((value) => resolveOnboardingAccount(value))
    .filter((selected) => selected.row);

  const mt5LoginFor = (selected) => [...onboardMt5Fields.querySelectorAll("[data-mt5-login]")]
    .find((input) => input.dataset.mt5Login === selected.value)?.value.trim() || "";

  const refreshOnboardingAccounts = () => {
    const previous = new Map([...onboardMt5Fields.querySelectorAll("[data-mt5-login]")]
      .map((input) => [input.dataset.mt5Login, input.value]));
    const mt5Sources = selectedOnboardingAccounts().filter((selected) =>
      selected.kind === "source" && selected.row.platform === "MT5");
    const selected = selectedOnboardingAccounts();
    const shown = selected.slice(0, 6).map((item) =>
      `${item.row.platform} ${accountShort(item.row.login_or_name, item.row.label)}`);
    const extra = selected.length > shown.length ? ` · +${selected.length - shown.length} more` : "";
    onboardAccountSummary.innerHTML = selected.length
      ? `<strong class="bright">${selected.length} account${selected.length === 1 ? "" : "s"} selected</strong><br>
         ${esc(shown.join(" · "))}${esc(extra)}`
      : "No accounts selected. Open the selector to choose one or more accounts.";
    const firm = accountsFirm();
    const livres = filterForFirm(onboardingOptions, firm).shown.length;
    onboardOpenAccounts.textContent = selected.length
      ? `Change accounts (${selected.length})`
      : firm ? `Select ${firm.name} accounts · ${livres} free` : "Select accounts";
    onboardMt5Fields.hidden = mt5Sources.length === 0;
    onboardMt5Fields.innerHTML = mt5Sources.map((selected) => `
      <div class="field" style="margin-bottom:6px">
        <label>MT5 login · ${esc(selected.row.label)} *</label>
        <input data-mt5-login="${esc(selected.value)}" inputmode="numeric"
               value="${esc(previous.get(selected.value) || "")}" placeholder="12345678">
      </div>`).join("");
  };

  const openAccountPicker = () => {
    const draft = new Set(selectedOnboardingValues);
    const firm = accountsFirm();
    const { shown, hidden, rule } = filterForFirm(onboardingOptions, firm);
    // Filtro com saída: conta nova cujo nome o padrão ainda não cobre não pode
    // ficar sem cadastro.
    let showAll = false;
    const filtered = () => rule !== null && !showAll;
    const visible = () => (filtered() ? shown : onboardingOptions);
    // Em massa, só o que está na tela. Sem mesa continua "todas do NinjaTrader":
    // misturar plataformas o cadastro recusa de qualquer jeito.
    const bulk = () => (filtered() ? shown
      : onboardingOptions.filter((o) => o.platform === "NT8"));

    modal.innerHTML = `
      <header><h1>Select accounts</h1><span class="spacer"></span>
        <span class="muted" id="picker-count"></span>
        <button class="btn ghost" id="picker-cancel">Cancel</button></header>
      <div style="padding:16px">
        <p class="muted" style="margin-top:0;line-height:1.7">
          Every account selected here will receive the <strong class="bright">same prop firm,
          model, account size, phase rules, current stage and purchase cost</strong> configured
          on the Setup screen. The app creates one separate challenge per account.
        </p>
        <div class="account-picker-filter" id="picker-filter"></div>
        <div class="account-picker-list" id="picker-list"></div>
        <div class="row" style="margin-top:12px">
          <button class="btn ghost" id="picker-all" type="button"></button>
          <button class="btn ghost" id="picker-clear" type="button">Clear</button>
          <span style="flex:1"></span>
          <button class="btn" id="picker-apply" type="button">Use selected accounts</button>
        </div>
      </div>`;

    const q = (id) => modal.querySelector(`#${id}`);
    const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

    const draw = () => {
      let aviso;
      if (!firm) {
        aviso = `<span class="muted">Pick the prop firm above to see only its accounts.</span>
          <span class="warn">Do not mix accounts from different firms, models or sizes.</span>`;
      } else if (showAll) {
        aviso = `<span><strong class="bright">All ${onboardingOptions.length} free accounts</strong>
          <span class="muted">— filter off. Pick only ${esc(firm.name)} accounts.</span></span>`;
      } else if (rule === "pattern") {
        aviso = `<span><strong class="bright">${esc(plural(shown.length, `${firm.name} account`))}</strong>
          <span class="muted">— names matching <code>${esc(firm.account_pattern)}</code></span></span>`;
      } else {
        const plataforma = firm.platform && firm.platform !== "Other" ? `${firm.platform} ` : "";
        aviso = `<span><strong class="bright">${esc(plural(shown.length, `${plataforma}account`))}</strong>
          <span class="muted">— ${esc(firm.name)} has no account name pattern.
          Add one under Firms to list only its accounts.</span></span>`;
      }
      if (firm && hidden.length) {
        aviso += `<button class="btn ghost" type="button" id="picker-toggle">${
          showAll ? `Only ${esc(firm.name)}` : `Show all ${onboardingOptions.length}`}</button>`;
      }
      q("picker-filter").innerHTML = aviso;

      const lista = visible();
      q("picker-list").innerHTML = lista.length
        ? lista.map((o) => `
          <label class="account-picker-option">
            <input type="checkbox" data-picker-account value="${esc(o.value)}"
                   ${draft.has(o.value) ? "checked" : ""}>
            <span>${esc(o.label)}</span>
          </label>`).join("")
        : `<div class="account-picker-empty muted">No free ${esc(firm?.name || "")} account found.${
            hidden.length ? " Show all to pick one the pattern missed." : ""}</div>`;

      modal.querySelectorAll("[data-picker-account]").forEach((input) => {
        input.onchange = () => {
          if (input.checked) draft.add(input.value);
          else draft.delete(input.value);
          refreshCount();
        };
      });
      const toggle = q("picker-toggle");
      if (toggle) toggle.onclick = () => { showAll = !showAll; draw(); };
      q("picker-all").textContent = filtered() ? `Select all ${firm.name}` : "Select all NT8";
      q("picker-all").disabled = !bulk().length;
      refreshCount();
    };
    const refreshCount = () => {
      q("picker-count").textContent = `${draft.size} selected`;
    };

    q("picker-cancel").onclick = () => modal.close();
    q("picker-all").onclick = () => {
      draft.clear();
      bulk().forEach((o) => draft.add(o.value));
      draw();
    };
    q("picker-clear").onclick = () => {
      draft.clear();
      draw();
    };
    q("picker-apply").onclick = () => {
      selectedOnboardingValues.clear();
      draft.forEach((value) => selectedOnboardingValues.add(value));
      modal.close();
      refreshOnboardingAccounts();
    };
    draw();
    showModal();
  };

  const refreshOnboardingStages = () => {
    const phases = Number(onboardPhases.value);
    const previous = onboardStatus.value;
    const options = statusOptions(phases)
      .filter((o) => ["phase1", "phase2", "funded"].includes(o.value));
    onboardStatus.innerHTML = options.map((o) =>
      `<option value="${o.value}" ${o.value === previous ? "selected" : ""}>${
        esc(o.label)}</option>`).join("");
    document.getElementById("onboard-p2-field").hidden = phases !== 2;
  };

  const existingOnboardingFirm = () => {
    const wanted = onboardFirm.value.trim().toLocaleLowerCase();
    return firms.find((f) => f.name.trim().toLocaleLowerCase() === wanted);
  };

  onboardOpenAccounts.onclick = openAccountPicker;
  onboardPhases.onchange = refreshOnboardingStages;
  // A mesa que decide quais contas o seletor mostra. O clique no seletor de
  // plano vale antes do campo: na Fundingpips a mesa está escolhida muitos
  // cliques antes de o plano fechar e preencher o formulário. O clique NÃO
  // escreve no campo, porque o campo é o que vai para o cadastro -- a mesa
  // nova sairia com as regras do plano anterior ainda nos outros campos.
  let pickerFirmName = null;
  const accountsFirm = () => {
    const wanted = (pickerFirmName || "").trim().toLocaleLowerCase();
    return (wanted && firms.find((f) => f.name.trim().toLocaleLowerCase() === wanted))
      || existingOnboardingFirm();
  };

  // Trocar de mesa depois de marcar contas: as que não são da mesa nova
  // sairiam cadastradas com o plano dela.
  const pruneForFirm = () => {
    const firm = accountsFirm();
    if (firm && selectedOnboardingValues.size) {
      const daMesa = new Set(filterForFirm(onboardingOptions, firm).shown.map((o) => o.value));
      const fora = [...selectedOnboardingValues].filter((value) => !daMesa.has(value));
      fora.forEach((value) => selectedOnboardingValues.delete(value));
      if (fora.length) {
        toast(`${fora.length} selected account${fora.length === 1 ? " is" : "s are"} `
          + `not ${firm.name} — removed`);
      }
    }
    refreshOnboardingAccounts();
  };

  onboardFirm.onchange = () => {
    // Digitar a mesa é escolha mais recente que o clique no seletor.
    pickerFirmName = null;
    pruneForFirm();
    const firm = existingOnboardingFirm();
    if (!firm) return;
    onboardPhases.value = String(firm.eval_phases || 2);
    if (firm.default_split != null) {
      document.getElementById("onboard-split").value = firm.default_split;
    }
    refreshOnboardingStages();
  };
  refreshOnboardingAccounts();
  refreshOnboardingStages();

  onboardButton.onclick = async () => {
    const selected = selectedOnboardingAccounts();
    const firmName = onboardFirm.value.trim();
    const size = Number(document.getElementById("onboard-size").value);
    const drawdown = Number(document.getElementById("onboard-drawdown").value);
    const evalPhases = Number(onboardPhases.value);
    const status = onboardStatus.value;
    const numberOrNull = (id) => {
      const raw = document.getElementById(id).value.trim();
      return raw === "" ? null : Number(raw);
    };

    if (!selected.length) return toast("Choose at least one account");
    if (!firmName) return toast("Enter the prop firm name");
    // Clicou numa mesa no seletor e não fechou modelo e tamanho: as contas
    // escolhidas são da mesa nova, mas o formulário ainda tem a mesa e as
    // regras do plano anterior. Cadastrar assim grava conta da Tradeify com o
    // drawdown da FFF.
    const mesaDoSeletor = accountsFirm();
    if (pickerFirmName && mesaDoSeletor
        && mesaDoSeletor.name.trim().toLocaleLowerCase() !== firmName.toLocaleLowerCase()) {
      return toast(`Finish picking the ${mesaDoSeletor.name} plan — the form still has ${firmName}`);
    }
    if (!(size > 0)) return toast("Enter the account size");
    if (!(drawdown > 0)) return toast("Enter the max drawdown");

    const platforms = new Set(selected.map((item) => item.row.platform));
    if (platforms.size !== 1) {
      return toast("Select accounts from only one platform");
    }
    const platform = selected[0].row.platform;
    const mt5Logins = new Map();
    for (const item of selected) {
      if (item.kind !== "source" || item.row.platform !== "MT5") continue;
      const login = mt5LoginFor(item);
      if (!/^\d+$/.test(login)) return toast(`Enter the MT5 login for ${item.row.label}`);
      if ([...mt5Logins.values()].includes(login)) return toast(`MT5 login ${login} is duplicated`);
      mt5Logins.set(item.value, login);
    }

    const modelInput = document.getElementById("onboard-model").value.trim();
    const modelName = modelInput || `${evalPhases} Step`;
    const targetP1 = numberOrNull("onboard-target-p1");
    const targetP2 = evalPhases === 2 ? numberOrNull("onboard-target-p2") : null;
    const dailyLoss = numberOrNull("onboard-daily-loss");
    const minDays = numberOrNull("onboard-min-days");
    const consistency = numberOrNull("onboard-consistency");
    const consistencyAddon = numberOrNull("onboard-consistency-addon");
    const addon = document.getElementById("onboard-addon")?.checked || false;
    const split = numberOrNull("onboard-split");
    const bufferMultiplier = numberOrNull("onboard-buffer-mult");
    const bufferCash = numberOrNull("onboard-buffer-cash");
    const cost = numberOrNull("onboard-cost");
    const opened = document.getElementById("onboard-date").value || null;
    const notes = document.getElementById("onboard-notes").value.trim() || null;

    const nonNegative = [targetP1, targetP2, dailyLoss, minDays, consistency,
      split, bufferMultiplier, bufferCash, cost];
    if (nonNegative.some((value) => value != null
        && (!Number.isFinite(value) || value < 0))) {
      return toast("Rule values cannot be negative");
    }
    if (minDays != null && !Number.isInteger(minDays)) {
      return toast("Minimum trading days must be an integer");
    }
    if (consistency != null && consistency > 100) {
      return toast("Consistency must be between 0 and 100");
    }
    if (split != null && split > 100) {
      return toast("Payout split must be between 0 and 100");
    }

    const created = { firmId: null, planId: null, accountIds: [], challengeIds: [] };
    const originalAccountPlans = new Map();
    const linkedAccountIds = [];

    onboardButton.disabled = true;
    try {
      await guard(async () => {
        let firm = existingOnboardingFirm();
        if (firm && firm.platform !== platform
            && !(firm.platform === "Tradovate" && platform === "NT8")) {
          throw new Error(`${firm.name} is ${firm.platform}, but the account is ${platform}`);
        }
        if (!firm) {
          firm = await save.createFirm({
            name: firmName,
            platform,
            eval_phases: evalPhases,
            default_split: split,
          });
          created.firmId = firm.id;
        }

        let plan = plans.find((pl) => Number(pl.firm_id) === Number(firm.id)
          && Number(pl.account_size) === size
          && String(pl.name || "").trim().toLocaleLowerCase() === modelName.toLocaleLowerCase());
        if (plan) {
          const existingPhases = Number(plan.eval_phases ?? firm.eval_phases ?? 2);
          if (existingPhases !== evalPhases) {
            throw new Error(`${modelName} already exists with ${existingPhases} phase(s)`);
          }
        } else {
          plan = await save.createPlan({
            firm_id: firm.id,
            name: modelName,
            account_size: size,
            eval_phases: evalPhases,
            profit_target: targetP1,
            profit_target_p2: targetP2,
            max_drawdown: drawdown,
            drawdown_type: document.getElementById("onboard-dd-type").value,
            daily_loss_limit: dailyLoss,
            min_trading_days: minDays ?? 0,
            consistency_pct: consistency,
            consistency_addon_pct: consistencyAddon,
            profit_split: split,
            // Zero por padrao, em qualquer plataforma. O +0,03 que ficava aqui
            // para NT8 era a protecao de slippage da epoca em que o desconto do
            // spread era chutado; hoje ele e medido dos proprios pares e entra
            // como divisao pela `delivery`, que escala com o multiplicador. A
            // migration 0024 zerou o campo em todos os planos justamente por
            // isso -- e este default o ressuscitava a cada plano NT8 novo.
            //
            // Somar constante em cima de um desconto proporcional distorce mais
            // onde menos se precisa: 0,03 sobre 0,06 e +50%, sobre 0,50 e +6%.
            // Para proteger de proposito, use `buffer_cash`: entra no gasto
            // antes da divisao e escala junto.
            buffer_multiplier: bufferMultiplier ?? 0,
            buffer_cash: bufferCash ?? 0,
            notes,
          });
          created.planId = plan.id;
        }

        for (const item of selected) {
          if (item.kind === "source") {
            const source = item.row;
            const login = platform === "MT5"
              ? mt5Logins.get(item.value) : source.login_or_name;
            const account = await save.createAccount({
              kind: "prop",
              platform,
              login_or_name: login,
              label: source.label,
              terminal_hash: source.terminal_hash,
              terminal_path: source.terminal_path,
              broker_server: source.broker_server,
              magic_source_part: magicSourcePart(platform, login),
              plan_id: plan.id,
              plan_source: "manual",
            });
            linkedAccountIds.push(account.id);
            created.accountIds.push(account.id);
          } else {
            const accountId = item.row.id;
            originalAccountPlans.set(accountId, {
              plan_id: item.row.plan_id ?? null,
              plan_source: item.row.plan_source ?? null,
            });
            await save.account(accountId, { plan_id: plan.id, plan_source: "manual" });
            linkedAccountIds.push(accountId);
          }
        }

        const phase = { phase1: "P1", phase2: "P2", funded: "FUNDED" }[status];
        for (const accountId of linkedAccountIds) {
          const challenge = await save.createChallenge({
            firm_id: firm.id,
            plan_id: plan.id,
            date_open: opened,
            status,
            target: targetP1,
            split_pct: split,
            consistency_addon: addon,
            comments: notes,
          });
          created.challengeIds.push(challenge.id);

          await save.createPhase({
            challenge_id: challenge.id,
            phase,
            account_id: accountId,
            started_at: new Date().toISOString(),
            outcome: "active",
          });

          if (cost != null && cost !== 0) {
            await save.createCashEvent({
              challenge_id: challenge.id,
              kind: "cost",
              amount: signedCash("cost", cost),
              occurred_on: opened || new Date().toISOString().slice(0, 10),
              source: "manual",
            });
          }
        }
      }, `${selected.length} prop account${selected.length === 1 ? "" : "s"} registered`);
      renderConfig();
    } catch (error) {
      const rollbackErrors = [];
      const rollback = async (label, fn) => {
        try {
          await fn();
        } catch (rollbackError) {
          rollbackErrors.push(`${label}: ${rollbackError.message}`);
        }
      };
      for (const challengeId of [...created.challengeIds].reverse()) {
        await rollback(`challenge ${challengeId}`, () => save.deleteChallenge(challengeId));
      }
      for (const accountId of [...created.accountIds].reverse()) {
        await rollback(`account ${accountId}`, () => save.deleteAccount(accountId));
      }
      for (const [accountId, originalPlan] of originalAccountPlans) {
        await rollback(`account plan ${accountId}`, () => save.account(accountId, originalPlan));
      }
      if (created.planId) await rollback("plan", () => save.deletePlan(created.planId));
      if (created.firmId) await rollback("firm", () => save.deleteFirm(created.firmId));
      if (rollbackErrors.length) toast(`Rollback error: ${rollbackErrors.join("; ")}`);
    } finally {
      if (document.body.contains(onboardButton)) onboardButton.disabled = false;
    }
  };

  // O plano define alvo, drawdown e regras -- sem ele o painel não tem o que medir.
  view.querySelectorAll("[data-plan]").forEach((sel) => {
    sel.onchange = async () => {
      await guard(() => save.account(Number(sel.dataset.plan), {
        plan_id: sel.value ? Number(sel.value) : null,
        // Escolha do usuário vence: marcada como manual, o coletor não a
        // sobrepõe mesmo que o saldo sugira outro tamanho.
        plan_source: sel.value ? "manual" : null,
      }), "Plan set");
      renderConfig();
    };
  });

  view.querySelectorAll("[data-report-account]").forEach((b) => {
    b.onclick = () => {
      const a = accounts.find((x) => x.id === Number(b.dataset.reportAccount));
      openIssueForm({
        area: "setup",
        targetTable: "accounts",
        targetId: a.id,
        targetLabel: `${accountShort(a.login_or_name, a.label)} · ${a.platform} · ${a.login_or_name}`,
      }, () => renderConfig());
    };
  });

  view.querySelectorAll("[data-toggle]").forEach((b) => {
    b.onclick = async () => {
      await guard(() => save.account(Number(b.dataset.toggle),
        { kind: b.dataset.kind === "live" ? "prop" : "live" }), "Account updated");
      renderConfig();
    };
  });

  view.querySelectorAll("[data-archive]").forEach((b) => {
    b.onclick = async () => {
      const ativa = b.dataset.active === "true";
      await guard(() => save.account(Number(b.dataset.archive), { is_active: !ativa }),
        ativa ? "Account archived" : "Account back");
      renderConfig();
    };
  });

  view.querySelectorAll("[data-del-account]").forEach((b) => {
    const trades = Number(b.dataset.trades);
    armDelete(b, trades ? `Delete + ${trades} trades?` : "Delete?", async () => {
      await guard(() => save.deleteAccount(Number(b.dataset.delAccount)), "Account deleted");
      renderConfig();
    });
  });

  view.querySelectorAll("[data-del-firm]").forEach((b) => {
    armDelete(b, "Firm + its plans?", async () => {
      await guard(() => save.deleteFirm(Number(b.dataset.delFirm)), "Firm deleted");
      renderConfig();
    });
  });

  view.querySelectorAll("[data-del-plan]").forEach((b) => {
    armDelete(b, "Sure?", async () => {
      await guard(() => save.deletePlan(Number(b.dataset.delPlan)), "Plan deleted");
      renderConfig();
    });
  });

  view.querySelectorAll("[data-claim]").forEach((b) => {
    b.onclick = async () => {
      const d = discovered.find((x) => x.id === Number(b.dataset.claim));
      const loginInput = view.querySelector(`[data-login="${d.id}"]`);
      const login = d.platform === "MT5" ? (loginInput?.value || "").trim() : d.login_or_name;
      if (d.platform === "MT5" && !login) return toast("Enter the MT5 login");

      await guard(() => save.createAccount({
        kind: b.dataset.kind,
        platform: d.platform,
        login_or_name: login,
        label: d.label,
        terminal_hash: d.terminal_hash,
        terminal_path: d.terminal_path,
        broker_server: d.broker_server,
        magic_source_part: magicSourcePart(d.platform, login),
      }), "Account registered");
      renderConfig();
    };
  });

  document.getElementById("change-password").onclick = async () => {
    const value = document.getElementById("new-password").value;
    if (value.length < 8) return toast("At least 8 characters");
    await guard(() => changePassword(value), "Password changed");
    document.getElementById("new-password").value = "";
  };

  document.getElementById("add-firm").onclick = async () => {
    const name = document.getElementById("firm-name").value.trim();
    if (!name) return toast("Enter a name");
    await guard(() => save.createFirm({
      name,
      platform: document.getElementById("firm-platform").value,
      eval_phases: Number(document.getElementById("firm-phases").value),
      default_split: Number(document.getElementById("firm-split").value) || null,
    }), "Firm added");
    renderConfig();
  };

  document.getElementById("add-plan").onclick = async () => {
    const size = Number(document.getElementById("plan-size").value);
    const target = Number(document.getElementById("plan-target").value);
    const drawdown = Number(document.getElementById("plan-dd").value);
    if (!firms.length) return toast("Add a firm first");
    if (!size) return toast("Enter the account size");
    // Alvo e drawdown são NOT NULL no banco: barrar aqui dá uma mensagem que se
    // entende, em vez do erro cru do Postgres.
    if (!target || !drawdown) return toast("Target and drawdown are required");

    await guard(() => save.createPlan({
      firm_id: Number(document.getElementById("plan-firm").value),
      name: document.getElementById("plan-name").value.trim() || null,
      account_size: size,
      profit_target: target,
      max_drawdown: drawdown,
    }), "Plan added");
    renderConfig();
  };
}

/**
 * Grava uma célula do Setup. O prefixo do campo diz a que tabela ela pertence
 * -- `wireEditables` liga a raiz inteira de uma vez, e a página tem três
 * tabelas editáveis.
 */
async function saveSetupField(field, id, raw, accounts, plans = []) {
  const [table, column] = field.split(":");
  const rowId = Number(id);
  const value = raw === "" ? null : raw;
  const number = () => (value === null ? null : Number(value));

  // Regex quebrada nao daria erro na hora: ela some dentro do coletor, o link
  // automatico simplesmente para de acontecer, e a pessoa fica esperando uma
  // ligacao que nunca vem. Conferir aqui custa uma linha.
  if (field === "firm:account_pattern" && value) {
    try {
      // O Python aceita `(?P<x>...)`; o JS so `(?<x>...)`. Traduzir antes de
      // testar evita reprovar um padrao valido no coletor.
      new RegExp(value.replace(/\(\?P</g, "(?<"));
    } catch (err) {
      return toast(`Invalid pattern: ${err.message}`);
    }
    // Padrão sem grupo também serve: ele separa as contas da mesa no
    // cadastro. Os grupos (?<funded>) e (?<size>) só acrescentam o link
    // automático da conta funded e o plano pelo nome -- a Blue Guardian não
    // escreve nenhum dos dois no nome da conta.
  }

  await guard(async () => {
    if (table === "firm") {
      const patch = ["eval_phases", "default_split"].includes(column)
        ? { [column]: number() } : { [column]: value };
      return save.firm(rowId, patch);
    }

    if (table === "plan") {
      const patch = ["drawdown_type", "name", "notes", "product"].includes(column)
        ? { [column]: value } : { [column]: number() };
      const salvo = await save.plan(rowId, patch);
      // Não é erro, é consequência: dizer na hora evita a pessoa procurar por
      // que a conta ainda pede dias depois de cumprir o mínimo digitado.
      if (["min_trading_days", "consistency_pct"].includes(column)) {
        const plano = { ...(plans.find((p) => p.id === rowId) || {}), ...patch };
        const nota = daysNote(plano.min_trading_days, plano.consistency_pct);
        if (nota) toast(nota);
      }
      return salvo;
    }

    // Conta: `cash_value` e `magic_source_part` são medidos/derivados, então a
    // correção precisa da marca -- sem ela o coletor devolve o valor antigo no
    // ciclo seguinte e a edição parece não ter funcionado.
    const account = accounts.find((a) => a.id === rowId) || {};
    const patch = ["cash_value", "magic_source_part"].includes(column)
      ? manualPatch(account, { [column]: number() })
      : { [column]: value };
    return save.account(rowId, patch);
  }, "Saved");

  renderConfig();
}

// ------------------------------------------------------- reporte de problema
//
// O que se ganha aqui é a LOCALIZAÇÃO. "O número está errado" sozinho custa uma
// conversa inteira para descobrir qual número; por isso o formulário já chega
// sabendo a tela, a linha e -- quando o usuário aponta -- o campo. Quem for
// consertar abre o reporte e vai direto ao lugar.

// Os campos que fazem sentido reportar em cada tipo de linha. Uma lista curta e
// específica vale mais que uma caixa de texto pedindo "descreva onde": o
// usuário reconhece o nome da coluna que está vendo na tela.
const REPORT_FIELDS = {
  challenges: [
    ["", "the row as a whole"],
    ["cost", "Cost"],
    ["p1_live", "Phase 1 live"],
    ["p2_live", "Phase 2 live"],
    ["funded_live", "Funded live"],
    ["funded_payout", "Payout"],
    ["cash_pnl", "Total PnL"],
    ["total_pnl", "Total"],
    ["multipliers", "Multiplier"],
    ["status", "Status"],
    ["date_open", "Opened"],
    ["firm", "Firm"],
    ["trades", "Trades / pairing"],
  ],
  accounts: [
    ["", "the account as a whole"],
    ["cash_value", "Balance"],
    ["plan_id", "Plan / size"],
    ["net_pnl", "P&L"],
    ["kind", "Prop or live"],
    ["login_or_name", "Account number"],
    ["progress", "Target / drawdown"],
  ],
};

// Telas que ja existiram: o reporte antigo continua mostrando o nome certo,
// mas ninguem escolhe elas de novo.
const AREAS_ANTIGAS = [["hedge", "Hedge"], ["calculator", "Calculator"]];

const AREAS = [
  ["challenges", "Challenges"],
  ["overview", "Overview"],
  ["unassigned", "Unassigned"],
  ["setup", "Setup"],
  ["collector", "Collector on the PC"],
  ["other", "Something else"],
];

async function refreshIssueCount() {
  try {
    state.openIssues = await load.openIssueCount();
  } catch {
    state.openIssues = 0; // a contagem é enfeite: não pode quebrar a navegação
  }
  renderNav();
}

/**
 * Abre o formulário de reporte já apontando para um lugar do sistema.
 *
 * `context` vem de quem chamou: a linha do challenge, a conta, ou nada quando é
 * a tela toda. `afterClose` existe porque o botão costuma ficar dentro de outro
 * modal -- ao fechar este, quem estava atrás precisa voltar.
 */
function openIssueForm(context = {}, afterClose) {
  const { area = "other", targetTable = null, targetId = null,
          targetLabel = null, field = "" } = context;
  const fields = REPORT_FIELDS[targetTable] || null;

  modal.innerHTML = `
    <header>
      <h1>Report a problem</h1>
      <span class="spacer"></span>
      <button class="btn ghost" id="close-modal">Cancel</button>
    </header>
    <div style="padding:16px;max-width:640px">
      ${targetLabel ? `<div class="panel"><div class="panel-body">
        <div class="dim" style="font-size:9px;letter-spacing:.12em;text-transform:uppercase">Where</div>
        <div class="bright" style="margin-top:4px">${esc(targetLabel)}</div>
      </div></div>` : ""}

      <div class="panel"><div class="panel-body">
        <div class="row">
          <div class="field"><label>Screen</label>
            <select id="i-area">${AREAS.map(([v, l]) =>
              `<option value="${v}" ${v === area ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
          </div>
          ${fields ? `<div class="field"><label>Which part</label>
            <select id="i-field">${fields.map(([v, l]) =>
              `<option value="${esc(v)}" ${v === field ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
          </div>` : ""}
        </div>
        <div class="field" style="margin-top:12px;width:100%">
          <label>What is wrong</label>
          <textarea id="i-note" rows="5" style="width:100%;resize:vertical"
                    placeholder="What you see, and what it should be."></textarea>
        </div>
        <div class="row" style="margin-top:12px">
          <button class="btn" id="i-send">Send</button>
        </div>
      </div></div>
    </div>`;

  showModal();
  const done = () => { modal.close(); if (afterClose) afterClose(); };
  modal.querySelector("#close-modal").onclick = done;

  modal.querySelector("#i-send").onclick = async () => {
    const note = modal.querySelector("#i-note").value.trim();
    if (!note) return toast("Say what is wrong");

    await guard(() => save.createIssue({
      area: modal.querySelector("#i-area").value,
      target_table: targetTable,
      target_id: targetId,
      target_label: targetLabel,
      field: (modal.querySelector("#i-field")?.value || null) || null,
      note,
    }), "Reported");
    await refreshIssueCount();
    done();
  };
  modal.querySelector("#i-note").focus();
}

async function renderIssues() {
  const [issues, isAdmin] = await Promise.all([load.issues(), load.isAdmin()]);
  state.isAdmin = isAdmin;
  const open = issues.filter((i) => i.status === "open");
  const closed = issues.filter((i) => i.status !== "open");

  const areaLabel = (v) => ([...AREAS, ...AREAS_ANTIGAS].find(([id]) => id === v) || [null, v])[1];
  const fieldLabel = (i) => {
    const list = REPORT_FIELDS[i.target_table] || [];
    return (list.find(([v]) => v === i.field) || [null, i.field])[1];
  };

  const row = (i) => `
    <tr>
      <td class="muted">${stamp(i.created_at)}</td>
      ${isAdmin ? `<td class="muted">${esc((i.reporter || "").split("@")[0])}</td>` : ""}
      <td>${badge(i.status === "open" ? "phase1" : "closed", areaLabel(i.area))}</td>
      <td>
        ${i.target_label ? `<span class="bright">${esc(i.target_label)}</span>`
                         : `<span class="dim">&mdash;</span>`}
        ${i.field ? `<span class="muted"> &middot; ${esc(fieldLabel(i))}</span>` : ""}
      </td>
      <td style="white-space:pre-wrap;min-width:260px">${esc(i.note)}</td>
      <td>
        <button class="btn ghost" data-issue-status="${i.id}"
                data-next="${i.status === "open" ? "resolved" : "open"}">${
          i.status === "open" ? "Resolve" : "Reopen"}</button>
        ${i.reporter === state.email
          ? `<button class="btn ghost" data-issue-del="${i.id}">Delete</button>` : ""}
      </td>
    </tr>`;

  const head = `<tr><th>When</th>${isAdmin ? "<th>Who</th>" : ""}<th>Screen</th>
    <th>Where</th><th>What is wrong</th><th></th></tr>`;
  const cols = isAdmin ? 6 : 5;

  render(`
    <div class="tool">
      <h2>Open reports</h2>
      <span class="hint">a number showing wrong, or a field you cannot fix. To point
        at one exact row, open it and use the <b>Report</b> button inside — the report
        then carries that row and field with it.</span>
      <span class="right">
        <span class="n" style="font-size:11px;color:var(--color-neutral-600)">${
          open.length} open · ${closed.length} resolved</span>
        <button class="btn" id="new-issue">New report</button>
      </span>
    </div>

    <div class="panel" style="margin-top:0">
      <div class="scroll"><table class="dt">
        <thead>${head}</thead>
        <tbody>${open.map(row).join("") ||
          `<tr><td colspan="${cols}">${empty("nothing reported")}</td></tr>`}</tbody>
      </table></div>
    </div>

    ${closed.length ? `
    <div class="tool" style="margin-top:36px">
      <h2>Resolved</h2>
      <span class="hint n">${closed.length}</span>
    </div>
    <div class="panel" style="margin-top:0;opacity:.62">
      <div class="scroll"><table class="dt">
        <thead>${head}</thead>
        <tbody>${closed.map(row).join("")}</tbody>
      </table></div>
    </div>` : ""}`);

  document.getElementById("new-issue").onclick = () =>
    openIssueForm({ area: "other" }, () => go("issues"));

  view.querySelectorAll("[data-issue-status]").forEach((b) => {
    b.onclick = async () => {
      await guard(() => save.setIssueStatus(Number(b.dataset.issueStatus), b.dataset.next),
        b.dataset.next === "resolved" ? "Resolved" : "Reopened");
      await refreshIssueCount();
      renderIssues();
    };
  });

  view.querySelectorAll("[data-issue-del]").forEach((b) => {
    b.onclick = async () => {
      await guard(() => save.deleteIssue(Number(b.dataset.issueDel)), "Deleted");
      await refreshIssueCount();
      renderIssues();
    };
  });
}

// ------------------------------------------------------ o que falta cadastrar
//
// Há coisas que o coletor não tem como descobrir sozinho: quanto o challenge
// custou (está no email da mesa, não na plataforma) e qual modelo a conta é
// quando dois têm o mesmo tamanho. Sem elas o painel calcula em cima de um
// buraco -- o multiplicador sai menor do que devia, o total ignora um custo que
// existiu -- e nada na tela denuncia isso.
//
// Por isso o aviso é ativo: aparece ao entrar, com o campo ali para preencher
// na hora. Some quando não há mais pendência, e não reaparece depois de
// dispensado -- só volta se surgir uma pendência NOVA, comparando a assinatura
// do que está pendente com a do que já foi visto.

const PENDING_SEEN = "tracking:pending-seen";

// NinjaTrader e Tradovate são a mesma conta por dois caminhos; a Tradeify
// cadastra a mesa como NT8 e o app aceita as duas grafias.
const FUTURES = new Set(["NT8", "Tradovate"]);

// Linha de produto da mesa. As regras de saque são DELA, não do texto que
// alguém digitou em `name` -- na base real havia um plano Select chamado
// "FLEX" e outro "1 Step". Lista curta de propósito: é chave de catálogo.
const PRODUCTS = [
  { value: "", label: "—" },
  { value: "select", label: "select" },
  { value: "growth", label: "growth" },
  { value: "lightning", label: "lightning" },
  { value: "other", label: "other" },
];

/**
 * Levanta o que só o usuário pode responder.
 *
 * Cada item traz o porquê junto: "falta o custo" não diz nada, "falta o custo,
 * e sem ele o multiplicador do hedge sai menor do que devia" diz.
 */
async function loadPending() {
  const [todoJournal, todoProgresso, todasContas, plans, todasFontes, phases,
         firms, policies] =
    await Promise.all([
      load.journal(), load.progress(), load.accounts(), load.plans(),
      load.discovered(), load.phasesOfPassed(), load.firms(),
      load.payoutPolicies().catch(() => [])]);

  // A pendência segue a máquina em foco: abrir o painel na VPS e ser cobrado
  // por uma conta que só existe no PC de casa é ruído, e ruído em aviso ensina
  // a ignorar o aviso.
  const accounts = keepOfMachine(todasContas, state.machine);
  const discovered = keepOfMachine(todasFontes, state.machine);
  const progress = keepByAccount(todoProgresso, todasContas, state.machine);
  const journal = keepChallenges(todoJournal, todoProgresso, todasContas, state.machine);

  // As políticas do plano daquele challenge: mesma mesa, mesmo produto, mesmo
  // tamanho. Sem `product` no plano não há como saber quais valem -- e chutar
  // ligaria regra de saque errada numa conta com dinheiro.
  const policiesFor = (challenge) => {
    const plano = plans.find((p) => p.id === challenge.plan_id);
    if (!plano?.product) return [];
    return policies.filter((pp) => pp.firm_id === plano.firm_id
      && pp.product === plano.product
      && Number(pp.account_size) === Number(plano.account_size));
  };

  const items = [];
  // Mesa sem padrao de nome nao consegue ligar a conta funded sozinha -- e a
  // pergunta vai voltar em toda aprovacao dela ate alguem preencher.
  const firmPattern = new Map(firms.map((f) => [f.name, Boolean(f.account_pattern)]));
  // Estes dois olham TODAS as contas de propósito: uma conta já cadastrada na
  // outra máquina continua cadastrada, e oferecê-la aqui criaria a mesma conta
  // duas vezes.
  const accountById = new Map(todasContas.map((a) => [a.id, a]));
  const claimed = new Set(todasContas.map((a) => `${a.platform}:${a.login_or_name}`));
  const inUse = new Set(progress.filter((p) => p.challenge_id).map((p) => p.account_id));
  const fundedPhase = new Set(phases.filter((p) => p.phase === "FUNDED")
    .map((p) => p.challenge_id));

  // Candidatas a conta funded: o que a descoberta achou e ninguem classificou,
  // mais conta ja registrada que nao pertence a challenge nenhum. Fonte MT5 nao
  // entra porque o login so aparece quando alguem digita -- essa fica no Setup.
  const freshAccounts = [
    ...discovered
      .filter((d) => d.platform !== "MT5" && !claimed.has(`${d.platform}:${d.login_or_name}`))
      .map((d) => ({ value: `source:${d.id}`, platform: d.platform,
                     name: d.login_or_name,
                     label: `${d.platform} · ${d.login_or_name} · found ${day(d.first_seen)}` })),
    ...accounts
      .filter((a) => a.kind === "prop" && a.is_active !== false && !inUse.has(a.id))
      .map((a) => ({ value: `account:${a.id}`, platform: a.platform,
                     name: a.login_or_name,
                     label: `${a.platform} · ${a.login_or_name} · registered` })),
  ];

  for (const c of journal) {
    const firmDaLinha = firms.find((f) => f.name === c.firm);
    // A conta que a mesa liberou já diz no nome como ela paga. Levar isso
    // junto na opção é o que permite preencher a política sozinho lá embaixo.
    const comPolitica = (lista) => lista.map((o) => ({
      ...o,
      policy: parseAccountName(o.name, firmDaLinha?.account_pattern)?.policy || null,
    }));

    // Bateu o alvo, o coletor NÃO aprovou por causa da consistência, e uma
    // conta funded daquela mesa apareceu na máquina. Duas evidências
    // independentes se contradizendo -- e é exatamente aí que vale perguntar
    // em vez de decidir.
    //
    // O caso real: plano cadastrado com mínimo de 2 dias e consistência de 40%,
    // que é uma combinação que ninguém passa nunca. A mesa aprovou, liberou a
    // conta funded, e o painel segurou a avaliação em `phase1` sem dizer por
    // quê. Aprovar sozinho seria pior: em plano cuja consistência é real, isso
    // daria alvo e multiplicador para uma conta reprovada.
    const travada = progress.find((p) => p.challenge_id === c.id
      && Number(p.target_left) <= 0
      && !p.blown
      && !Number(p.days_left)
      && p.consistency_pct != null
      // Dentro da folga o coletor ja aprova sozinho; so acima dela ha o que perguntar.
      && Number(p.best_day_pct) > Number(p.consistency_pct) + CONSISTENCY_SLACK_PCT);

    if (travada && !fundedPhase.has(c.id)
        && ["phase1", "phase2"].includes(c.status)) {
      const tamanho = Number(plans.find((p) => p.id === c.plan_id)?.account_size) || null;
      const candidatas = freshAccounts.filter((op) => {
        const lido = parseAccountName(op.name, firmDaLinha?.account_pattern);
        return lido?.funded && (!lido.size || !tamanho || lido.size === tamanho);
      });
      if (candidatas.length) {
        items.push({
          key: `approved:${c.id}`,
          kind: "activation",
          id: c.id,
          options: comPolitica(candidatas),
          policies: policiesFor(c),
          title: `${c.account_ids || "?"} · ${c.firm || "?"}`,
          ask: "Hit the target, but consistency says no. Did the firm approve it?",
          why: `Profit is there (${num(travada.pnl, 0)} of `
            + `${num(travada.profit_target, 0)}), but the best day was `
            + `${num(travada.best_day_pct, 1)}% and this plan allows `
            + `${num(travada.consistency_pct, 0)}% — so the collector held it back.`
            + ` A funded account from ${c.firm} showed up on this PC anyway.`
            // A causa mais provável, e que se conserta de vez: a avaliação veio
            // com o add-on de consistência e ninguém marcou.
            + (!travada.consistency_addon && travada.consistency_addon_pct
              ? ` This plan offers a ${num(travada.consistency_addon_pct, 0)}%`
                + " add-on and this challenge is not marked as having it —"
                + " if you bought it, marking that fixes this for good."
              : "")
            + " Confirm and it becomes funded, linked to the account you pick.",
        });
      }
    }

    // Avaliação aprovada esperando a conta funded. A mesa libera uma conta
    // nova, com outro número, e é essa ligação que ninguém consegue deduzir.
    if (c.status === "passed" && !fundedPhase.has(c.id)) {
      items.push({
        key: `activation:${c.id}`,
        kind: "activation",
        id: c.id,
        options: comPolitica(freshAccounts),
        policies: policiesFor(c),
        title: `${c.account_ids || "?"} · ${c.firm || "?"}`,
        ask: "Passed. Which account did the firm activate?",
        why: !freshAccounts.length
          ? "No unassigned account showed up yet. When the firm activates it, the"
            + " collector finds it on its own and this question comes back."
          : "The collector already sees new accounts on this PC, but the funded"
            + " number does not derive from the evaluation one — only you know"
            + " which is which. Pick it and the challenge moves to funded, with"
            + " the new account carrying the funded phase."
            // Sem padrao a pergunta volta em TODA aprovacao desta mesa. Dizer
            // isso aqui e o que transforma um clique repetido num conserto.
            + (firmPattern.get(c.firm) === false
              ? ` — ${c.firm || "this firm"} has no account name pattern, so this`
                + " will be asked every time it passes. Fill the pattern in"
                + " Setup → Firms and the link happens on its own from then on."
              : ""),
      });
    }

    // Rede de segurança. Quem marca conta estourada é o coletor, no ciclo
    // seguinte ao estouro -- isto só aparece se ele estiver parado, e aí o
    // clique resolve na mão.
    if (c.drawdown_blown && c.status !== "failed") {
      items.push({
        key: `failed:${c.id}`,
        kind: "failed",
        id: c.id,
        title: `${c.account_ids || "?"} · ${c.firm || "?"}`,
        ask: "This account hit the drawdown floor.",
        why: `It is still marked as ${statusLabel(c.status, c.eval_phases)}, so`
          + " the panel keeps giving it a target and a multiplier as if it were"
          + " alive. The collector marks this on its own — seeing it here means"
          + " it is not running.",
      });
    }

    // Ciclo da Flex fechado e a conta voltou a operar. Quem opera essas contas
    // só volta depois que o dinheiro cai -- então o saque foi pago e ninguém
    // registrou. Enquanto não registrar, o relógio não zera, o sacável mostra
    // dinheiro que já saiu e a folga de drawdown fica maior do que é.
    if (c.traded_after_cycle && Number(c.payout_winning_days) > 0
        && Number(c.winning_days) >= Number(c.payout_winning_days)) {
      items.push({
        key: `payout:${c.id}:${c.cycle_closed_on}`,
        kind: "payout",
        id: c.id,
        title: `${c.account_ids || "?"} · ${c.firm || "?"}`,
        ask: "Did this account pay out?",
        why: `${c.payout_winning_days} winning days closed on `
          + `${day(c.cycle_closed_on)}, and it traded again on `
          + `${day(c.resumed_on)}.`,
        // Os tres campos ja vem preenchidos com o que a mesa liberava: o
        // normal e confirmar e salvar. A data e o dia em que voltou a operar,
        // porque e o primeiro dia em que o dinheiro comprovadamente ja tinha
        // caido -- e e ela que reinicia o ciclo.
        net: c.funded_withdrawable,
        gross: c.funded_gross_request,
        date: c.resumed_on,
        firm: c.firm,
        accounts: c.account_ids,
        split: c.split_pct,
      });
    }

    // Custo: linha importada da planilha já traz o número, então fica de fora --
    // o aviso é para o que o coletor criou e ninguém preencheu.
    if (c.import_source || Number(c.cost_entries) > 0) continue;
    items.push({
      key: `cost:${c.id}`,
      kind: "cost",
      id: c.id,
      title: `${c.account_ids || "?"} · ${c.firm || "?"}`,
      ask: "What did this challenge cost?",
      why: "It is the starting point of the hedge multiplier — without it the"
        + " panel recommends a smaller hedge than it should.",
      date: c.date_open,
    });
  }

  for (const a of progress) {
    const account = accountById.get(a.account_id) || {};
    if (!a.plan_id || a.plan_source === "inferred") {
      items.push({
        key: `plan:${a.account_id}`,
        kind: "plan",
        id: a.account_id,
        platform: account.platform,
        title: `${accountShort(a.login_or_name)} · ${a.login_or_name}`,
        ask: a.plan_id
          ? `Is this really ${a.plan_name || "?"} ${money0(a.account_size)}?`
          : "Which model is this account?",
        why: a.plan_id
          ? "Guessed from the balance. Two models can share a size with"
            + ` different drawdowns (${money0(a.max_drawdown)} here), and the`
            + " drawdown is what sets the multiplier."
          : "Without the plan there is no target and no drawdown to measure"
            + " against, so this account gets no multiplier at all.",
      });
      continue;
    }
    if (a.phase == null && Number(a.days_traded) > 0) {
      items.push({
        key: `challenge:${a.account_id}`,
        kind: "challenge",
        id: a.account_id,
        title: `${accountShort(a.login_or_name)} · ${a.login_or_name}`,
        ask: "This account has trades but no challenge.",
        why: `${a.days_traded} day(s) traded and ${cash(a.pnl)} of result are`
          + " sitting outside every total until it belongs to one.",
      });
    }
  }

  return { items, plans, accounts };
}

/** Roda depois da primeira tela: o aviso não pode atrasar o que já ia carregar. */
// ------------------------------------------------------------ contabilidade
//
// A faixa acima da tela: aviso para a contabilidade que ainda nao saiu. Sem
// API nao existe "entregue" -- o que o coletor sabe e se viu a mensagem na
// conversa. Pendente ha pouco e normal (o coletor tenta em ate 15 s); a faixa
// so aparece quando ja passou tempo demais ou quando ele desistiu.
const NOTICE_GRACE_MS = 30 * 60e3;
const NOTICE_WINDOW_DAYS = 45;
const WHY_LOCKED = "tela bloqueada";

function noticeWhat(r) {
  const p = r.payload || {};
  if (r.kind === "payout_notice") {
    return `Payout notice · ${p.short || "?"}${p.firm ? ` · ${p.firm}` : ""}${
      p.amount != null ? ` · ${money0(p.amount)}` : ""}`;
  }
  if (r.kind === "monthly_report") return `Monthly statement · ${monthLabel(r.period)}`;
  if (r.kind === "monthly_supplement") return `Statement supplement · ${monthLabel(r.period)}`;
  if (r.kind === "invoice_ready") {
    return `Invoice ready (to you) · ${p.taker || "?"}${p.short ? ` · ${p.short}` : ""}${
      p.usd != null ? ` · ${money0(p.usd)}` : ""}`;
  }
  return "Test message";
}

function noticeWhy(r) {
  if (r.status === "staged") return "ready in WhatsApp (Edge) — press Enter there to send it";
  if (r.last_error === WHY_LOCKED) return "the sending PC is locked or off";
  const tries = `${r.attempts} attempt${r.attempts === 1 ? "" : "s"}`;
  if (r.status === "failed") return `gave up after ${tries}${r.last_error ? ` — ${r.last_error}` : ""}`;
  if (r.last_error) return `${tries} — ${r.last_error}`;
  return "the collector hasn't picked it up yet";
}

function noticeRow(r) {
  if (r.status === "staged") {
    // Pronto no WhatsApp: o tracker nunca envia, o Enter e dele (0091).
    return `<div class="notice">
    <span class="warn">WhatsApp</span>
    <span class="ntx"><b>${esc(noticeWhat(r))} is ready — press Enter in WhatsApp</b>
      <span class="muted">${esc(noticeWhy(r))} · since ${esc(stamp(r.staged_at || r.last_attempt_at))}</span></span>
    <button class="btn ghost" type="button" data-outbox="${r.id}" data-act="manual">Sent</button>
    <button class="btn ghost" type="button" data-outbox="${r.id}" data-act="retry">Prepare again</button>
  </div>`;
  }
  return `<div class="notice">
    <span class="warn">Accounting</span>
    <span class="ntx"><b>${esc(noticeWhat(r))} hasn't reached the office</b>
      <span class="muted">${esc(noticeWhy(r))} · since ${esc(stamp(r.last_attempt_at || r.created_at))}</span></span>
    <button class="btn ghost" type="button" data-outbox="${r.id}" data-act="retry">Retry</button>
    <button class="btn ghost" type="button" data-outbox="${r.id}" data-act="manual">Sent by hand</button>
  </div>`;
}

async function refreshAccounting() {
  const box = document.getElementById("notices");
  if (!box) return;
  if (!state.email) { box.innerHTML = ""; return; }
  let rows;
  try {
    if (state.accounting === undefined) {
      state.accounting = await load.accountingSettings();
      renderNav();   // a aba Accounting so existe para quem tem a linha
    }
    if (!state.accounting) { box.innerHTML = ""; return; }
    rows = await load.accountingOutbox(new Date(Date.now() - NOTICE_WINDOW_DAYS * 864e5).toISOString());
  } catch (err) {
    console.error("accounting:", err);
    return;   // offline: a faixa que esta fica
  }
  const now = Date.now();
  // Pendente com erro aparece na hora: o motivo ja e informacao (PC bloqueado,
  // contato errado). Sem erro, espera a folga -- o coletor pode so nao ter
  // passado ainda.
  const stuck = rows.filter((r) => r.status === "failed" || r.status === "staged"
    || (r.status === "pending" && (r.last_error || now - new Date(r.created_at) > NOTICE_GRACE_MS)));
  box.innerHTML = stuck.map(noticeRow).join("");
  box.querySelectorAll("[data-outbox]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      const retry = b.dataset.act === "retry";
      try {
        await guard(() => (retry ? save.outboxRetry : save.outboxManual)(Number(b.dataset.outbox)),
          retry ? "Back in the queue" : "Marked as sent by hand");
      } catch {
        b.disabled = false;
        return;
      }
      refreshAccounting();
    };
  });
}

async function checkPending() {
  // Offline não é motivo para atrapalhar quem já está com a tela aberta. Mas
  // engolir calado também não serve: sem o console, uma falha aqui vira "o
  // aviso simplesmente nunca aparece", que foi exatamente o que aconteceu.
  const { items, plans, accounts } = await loadPending().catch((err) => {
    console.error("pending:", err);
    return { items: [], plans: [], accounts: [] };
  });
  state.pendingSetup = items.length;
  renderNav();
  if (!items.length) return;

  const signature = items.map((i) => i.key).sort().join(",");
  let seen = "";
  try {
    seen = localStorage.getItem(PENDING_SEEN) || "";
  } catch {
    seen = "";   // Janela anônima: mostra sempre, que é o lado seguro.
  }
  if (seen === signature) return;
  openPendingForm(items, plans, accounts, signature);
}

/**
 * Liga a conta funded ao challenge aprovado.
 *
 * A fase FUNDED nasce SEM `started_at`: ela cobre tudo o que a conta nova fez,
 * inclusive o que já foi operado antes de alguém abrir o painel. Uma janela
 * começando agora deixaria essas trades órfãs, e órfã não entra em total
 * nenhum -- é o buraco silencioso que este tracker existe para não ter.
 */
async function activateFunded(challengeId, choice, payoutPolicyId = null) {
  const [kind, rawId] = choice.split(":");
  const id = Number(rawId);
  let accountId = id;

  if (kind === "source") {
    const [discovered, journal] = await Promise.all([load.discovered(), load.journal()]);
    const source = discovered.find((d) => d.id === id);
    const challenge = journal.find((c) => c.id === challengeId) || {};
    const created = await save.createAccount({
      kind: "prop",
      platform: source.platform,
      login_or_name: source.login_or_name,
      label: source.label,
      terminal_hash: source.terminal_hash,
      terminal_path: source.terminal_path,
      broker_server: source.broker_server,
      magic_source_part: magicSourcePart(source.platform, source.login_or_name),
      // O plano é o mesmo do challenge: a conta funded segue as regras que a
      // avaliação seguia, e sem plano ela não teria drawdown para medir.
      plan_id: challenge.plan_id ?? null,
      plan_source: challenge.plan_id ? "manual" : null,
      payout_policy_id: payoutPolicyId,
    });
    accountId = created.id;
  } else if (payoutPolicyId) {
    // Conta que já existia: a política é a única coisa nova que ela ganha aqui.
    await save.account(accountId, { payout_policy_id: payoutPolicyId });
  }

  // Vindo de uma avaliação que o coletor NÃO conseguiu aprovar -- porque a
  // regra cadastrada reprovava e a mesa aprovou mesmo assim -- a fase da
  // avaliação ainda está aberta. Fechar aqui é o que `mark_challenge_passed`
  // teria feito: sem isso ela fica `active` para sempre e o challenge tem duas
  // fases vivas ao mesmo tempo.
  const abertas = await load.phases(challengeId);
  const avaliacao = abertas.find((p) => p.phase !== "FUNDED" && !p.ended_at);
  if (avaliacao) {
    await save.phase(avaliacao.id, {
      outcome: "passed",
      ended_at: new Date().toISOString(),
    });
  }

  await save.createPhase({
    challenge_id: challengeId,
    phase: "FUNDED",
    account_id: accountId,
    outcome: "active",
  });
  // Plano com taxa de ativação (Top One) deixa a pergunta do custo dela no
  // bloco "What did you pay?" da aba Challenges, como faz o coletor.
  const [journal, plans] = await Promise.all([load.journal(), load.plans()]);
  const planId = journal.find((c) => c.id === challengeId)?.plan_id;
  const taxa = plans.find((p) => p.id === planId)?.activation_fee;
  // O status por último: se a criação da fase falhar, o challenge continua em
  // `passed` e a pergunta volta no ciclo seguinte em vez de sumir pela metade.
  await save.challenge(challengeId, {
    status: "funded",
    ...(taxa ? { activation_cost_due: new Date().toISOString().slice(0, 10) } : {}),
  });
}

function openPendingForm(items, plans, accounts, signature) {
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  // Plano só faz sentido dentro da mesma plataforma: um plano CFD não descreve
  // uma conta de futuros, por mais que os dois tamanhos sejam 50k.
  const plansFor = (platform) => plans.filter((pl) => {
    const firm = pl.prop_firms?.platform;
    if (!firm || !platform) return true;   // cadastro pela metade não esconde nada
    return FUTURES.has(platform) ? FUTURES.has(firm) : firm === platform;
  });

  const field = (item) => {
    if (item.kind === "cost") {
      return `<div class="row" style="margin-top:8px">
        <div class="field"><label>Cost paid</label>
          <input type="number" min="0" step="0.01" data-pending-cost="${item.id}"
                 placeholder="99.00" inputmode="decimal"></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" data-save-cost="${item.id}"
                  data-date="${esc(item.date || "")}">Save</button></div>
      </div>`;
    }
    if (item.kind === "plan") {
      const account = accountById.get(item.id) || {};
      const options = plansFor(item.platform);
      return `<div class="row" style="margin-top:8px">
        <div class="field wide"><label>Model</label>
          <select data-pending-plan="${item.id}">
            <option value="">— pick the model —</option>
            ${options.map((pl) => `<option value="${pl.id}" ${
              pl.id === account.plan_id ? "selected" : ""}>${esc(
              `${pl.prop_firms?.name || "?"} · ${pl.name || "?"} · ${
                money0(pl.account_size)} · ${money0(pl.max_drawdown)} dd`)}</option>`).join("")}
          </select></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" data-save-plan="${item.id}">Confirm</button></div>
      </div>`;
    }
    if (item.kind === "activation") {
      if (!item.options.length) return "";
      // A política de saque é escolha PERMANENTE da conta, feita neste
      // momento -- é o que a mesa pede ao ativar. E é ela que diz quanto do
      // lucro pode sair: sem ela o painel volta a contar dinheiro travado
      // como se fosse sacável.
      const politicas = item.policies || [];
      return `<div class="row" style="margin-top:8px">
        <div class="field wide"><label>Funded account</label>
          <select data-pending-activation="${item.id}">
            <option value="">— which one —</option>
            ${item.options.map((o) => `<option value="${esc(o.value)}" data-policy="${
              esc(o.policy || "")}">${esc(o.label)}</option>`).join("")}
          </select></div>
        ${politicas.length ? `<div class="field wide">
          <label>Payout policy · permanent</label>
          <select data-pending-policy="${item.id}">
            <option value="">— how it pays —</option>
            ${politicas.map((p) => `<option value="${p.id}" data-policy="${
              esc(p.policy || "")}" title="${esc(p.notes || "")}">${
              esc(`${p.label} · ${p.buffer > 0 ? `buffer ${money0(p.buffer)}` : "no buffer"}`
                  + `${p.winning_days_required
                      ? ` · ${p.winning_days_required} winning days` : " · pays daily"}`
                  + `${p.pct_of_total ? ` · ${num(p.pct_of_total, 0)}% of total` : ""}`
                  + `${p.cap ? ` · cap ${money0(p.cap)}` : ""}`)}</option>`).join("")}
          </select></div>` : ""}
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" data-save-activation="${item.id}">Activate</button></div>
      </div>`;
    }
    if (item.kind === "payout") {
      return `<div class="row" style="margin-top:8px">
        <div class="field"><label>Net received</label>
          <input type="number" min="0.01" step="0.01" inputmode="decimal"
                 data-pending-payout="${item.id}" value="${esc(item.net ?? "")}"></div>
        <div class="field"><label title="the amount on the firm's payout certificate, before the split">Gross withdrawn · certificate</label>
          <input type="number" min="0.01" step="0.01" inputmode="decimal"
                 data-pending-gross="${item.id}" value="${esc(item.gross ?? "")}"></div>
        <div class="field"><label>Received on</label>
          <input type="date" data-pending-payout-date="${item.id}"
                 value="${esc(item.date || "")}"></div>
        <div class="field auto"><label>&nbsp;</label>
          <button class="btn" data-save-payout="${item.id}">Save</button></div>
      </div>
      <div class="row" style="margin-top:4px">
        <div class="field wide"><label title="the firm's payout certificate or the Rise invoice — gross, date and number fill in from it">Certificate / invoice</label>
          <div data-pending-proof="${item.id}"></div></div>
        <div class="field"><label title="the date printed on the certificate/invoice — competence of the NFS-e">Certificate date</label>
          <input type="date" data-pending-proof-date="${item.id}"></div>
        <div class="field"><label>Invoice / certificate no.</label>
          <input type="text" data-pending-proof-ref="${item.id}" placeholder="read from the file"></div>
      </div>`;
    }
    if (item.kind === "failed") {
      return `<div class="row" style="margin-top:8px">
        <div class="field auto"><button class="btn ghost danger"
          data-save-failed="${item.id}">Mark as failed</button></div>
      </div>`;
    }
    return `<div class="row" style="margin-top:8px">
      <div class="field auto"><button class="btn ghost" data-go-setup="1">
        Open Setup to register it</button></div>
    </div>`;
  };

  modal.innerHTML = `
    <header><h1>${items.length} thing${items.length === 1 ? "" : "s"} only you can fill in</h1>
      <span class="spacer"></span>
      <button class="btn ghost" id="pending-later">Later</button></header>
    <div style="padding:16px;max-height:74vh;overflow:auto">
      <p class="muted" style="margin-top:0;line-height:1.8">
        The collector reads the platforms on its own.
        <strong class="bright">This it cannot read.</strong>
      </p>
      ${items.map((item) => `
        <div class="pending-item">
          <div class="pending-head">
            <strong class="bright">${esc(item.title)}</strong>
            <span class="muted">${esc(item.ask)}</span>
          </div>
          <p class="pending-why">${esc(item.why)}</p>
          ${field(item)}
        </div>`).join("")}
      <p class="muted" style="font-size:9px;margin-bottom:0">
        Closing this is fine — it comes back only if something new shows up, and
        the Setup tab keeps the count.
      </p>
    </div>`;

  const remember = () => {
    try {
      localStorage.setItem(PENDING_SEEN, signature);
    } catch {
      // Sem armazenamento o aviso volta na próxima entrada. Chato, não errado.
    }
  };

  modal.querySelector("#pending-later").onclick = () => {
    remember();
    modal.close();
  };

  modal.querySelectorAll("[data-save-cost]").forEach((b) => {
    b.onclick = async () => {
      const id = Number(b.dataset.saveCost);
      const input = modal.querySelector(`[data-pending-cost="${id}"]`);
      const amount = Number(input.value);
      if (!amount) return toast("Enter the cost");
      await guard(() => save.createCashEvent({
        challenge_id: id,
        kind: "cost",
        amount: signedCash("cost", amount),
        occurred_on: b.dataset.date || new Date().toISOString().slice(0, 10),
        source: "manual",
      }), "Cost saved");
      finishPending();
    };
  });

  modal.querySelectorAll("[data-save-plan]").forEach((b) => {
    b.onclick = async () => {
      const id = Number(b.dataset.savePlan);
      const select = modal.querySelector(`[data-pending-plan="${id}"]`);
      if (!select.value) return toast("Pick the model");
      // `manual` trava a escolha: o coletor não a sobrepõe mais, e é isso que
      // faz o aviso sumir de vez para esta conta.
      await guard(() => save.account(id, {
        plan_id: Number(select.value),
        plan_source: "manual",
      }), "Model confirmed");
      finishPending();
    };
  });

  // Escolher a conta preenche a política que o NOME dela declara. Sem travar:
  // é sugestão, e quem já escolheu na mão manda. Era o passo que ficava em
  // branco -- e conta sem política faz o painel mostrar como sacável o lucro
  // inteiro, inclusive o que a mesa só libera no fim do ciclo.
  modal.querySelectorAll("[data-pending-activation]").forEach((select) => {
    select.onchange = () => {
      const politica = select.selectedOptions[0]?.dataset.policy;
      const campo = modal.querySelector(
        `[data-pending-policy="${select.dataset.pendingActivation}"]`);
      if (!politica || !campo || campo.value) return;
      const achou = [...campo.options].find((o) => o.dataset.policy === politica);
      if (!achou) return;
      campo.value = achou.value;
      toast(`The account name says ${politica} — payout policy filled in`);
    };
  });

  modal.querySelectorAll("[data-save-activation]").forEach((b) => {
    b.onclick = async () => {
      const id = Number(b.dataset.saveActivation);
      const select = modal.querySelector(`[data-pending-activation="${id}"]`);
      if (!select.value) return toast("Pick the account");
      // Só cobra a política quando há alguma cadastrada: mesa sem catálogo não
      // pode travar a ativação, que é o passo que realmente importa.
      const policy = modal.querySelector(`[data-pending-policy="${id}"]`);
      if (policy && !policy.value) return toast("Pick the payout policy — it is permanent");
      await guard(() => activateFunded(id, select.value,
        policy ? Number(policy.value) : null), "Funded");
      finishPending();
    };
  });

  // Uma caixa de colar por saque pendente. Com uma so, o Ctrl+V em qualquer
  // lugar do modal serve; com varias, e preciso clicar na caixa certa.
  const proofs = new Map();
  const proofHosts = [...modal.querySelectorAll("[data-pending-proof]")];
  proofHosts.forEach((host) => {
    const id = host.dataset.pendingProof;
    const q = (attr) => modal.querySelector(`[${attr}="${id}"]`);
    proofs.set(id, mountProofZone(host, {
      pasteTarget: proofHosts.length === 1 ? modal : null,
      onRead: (r) => {
        const item = items.find((i) => i.kind === "payout" && String(i.id) === id) || {};
        const bruto = grossFromProof(r, item.split);   // Rise: valor pago ÷ split
        if (bruto != null) q("data-pending-gross").value = bruto.toFixed(2);
        if (r.date) q("data-pending-proof-date").value = r.date;
        if (r.ref) q("data-pending-proof-ref").value = r.ref;
      },
    }));
  });

  modal.querySelectorAll("[data-save-payout]").forEach((b) => {
    b.onclick = async () => {
      const id = Number(b.dataset.savePayout);
      const proof = proofs.get(String(id));
      const item = items.find((i) => i.kind === "payout" && i.id === id) || {};
      // Leitura do comprovante ainda rodando: espera, ela preenche bruto, data e numero.
      if (proof?.reading) {
        b.disabled = true;
        toast("Reading the certificate — one moment");
        try { while (proof.reading) await proof.reading; } finally { b.disabled = false; }
      }
      const valor = (attr) => Number(modal.querySelector(`[${attr}="${id}"]`).value);
      const net = valor("data-pending-payout");
      const gross = valor("data-pending-gross");
      const date = modal.querySelector(`[data-pending-payout-date="${id}"]`).value;
      if (!(net > 0)) return toast("Enter what you received");
      if (!(gross >= net)) return toast("Gross must cover what you received");
      if (!date) return toast("Enter the date you received it");
      const nota = netAboveNote(net, gross, item.split);
      if (nota != null && !confirm(`Net received ${money(net)} is above certificate × ${num(item.split, 0)}% split = `
          + `${money(nota)}. What lands in the wallet can't exceed that — the transfer fee only takes. `
          + "Enter what actually landed. Save anyway?")) return;
      // Sem redeposito aqui: é o caso raro, e ele se corrige na linha do
      // challenge. Perguntar tudo de uma vez é o que faz ninguém responder.
      const row = {
        challenge_id: id, kind: "payout", amount: net, gross_amount: gross, redeposit_amount: 0,
        occurred_on: date, source: "manual",
        proof_date: modal.querySelector(`[data-pending-proof-date="${id}"]`).value || null,
        proof_ref: modal.querySelector(`[data-pending-proof-ref="${id}"]`).value.trim() || null,
      };
      await guard(async () => {
        if (proof?.file) {
          row.proof_path = await save.proofFile(proofFileName(item.firm, item.accounts, date, proof.file), proof.file);
        }
        return save.createCashEvent(row);
      }, "Payout saved");
      finishPending();
    };
  });

  modal.querySelectorAll("[data-save-failed]").forEach((b) => {
    b.onclick = async () => {
      await guard(() => save.challenge(Number(b.dataset.saveFailed),
        { status: "failed" }), "Marked as failed");
      finishPending();
    };
  });

  modal.querySelectorAll("[data-go-setup]").forEach((b) => {
    b.onclick = () => {
      remember();
      modal.close();
      go("config");
    };
  });

  // Depois de gravar, refaz a lista: sobrou pendência, o aviso continua com o
  // que sobrou; acabou, fecha e o contador zera.
  async function finishPending() {
    const fresh = await loadPending();
    state.pendingSetup = fresh.items.length;
    renderNav();
    if (!fresh.items.length) {
      modal.close();
      return go(state.page);
    }
    openPendingForm(fresh.items, fresh.plans, fresh.accounts,
                    fresh.items.map((i) => i.key).sort().join(","));
  }

  showModal();
}

// -------------------------------------------------------------- calculadora

// -------------------------------------------------------------------- plan

/**
 * O que fazer hoje para chegar na meta. A lista sai de `buildPlan`
 * (web/js/plan.js); os alvos e o multiplicador de cada conta vêm do coletor.
 * O que o tracker enxerga se marca sozinho -- a conta operou, as avaliações
 * foram compradas, o hedge cobre --; o que ele não vê ("pedi o saque",
 * "queimei") tem botão.
 */
async function renderPlan() {
  const [journal, progress, accounts, firms, plans, policies, today, settings] = await Promise.all([
    load.journal(), load.progress(), load.accounts(), load.firms(), load.plans(),
    load.payoutPolicies().catch(() => []), load.tradedToday().catch(() => []), load.settings()]);
  const session = sessionDay();
  const semana = weekOf(session);
  const mes = monthOf(session);
  const corte = mes.start < semana.start ? mes.start : semana.start;
  const janela = addDays(session, -45);
  const liveIds = accounts.filter((a) => a.kind === "live").map((a) => a.id);
  const [checkRows, cashRows, liveDays] = await Promise.all([
    load.planChecks(janela).catch(() => []),
    load.cashSince(corte).catch(() => []),
    load.liveDaysSince(mes.start, liveIds).catch(() => [])]);
  const plan = buildPlan({
    journal, progress, accounts, firms, plans, policies, today, settings,
    checks: new Set(checkRows.map((r) => r.task_key)), cash: cashRows, liveDays,
  });
  const g = plan.goal, w = plan.week, d = plan.deposit;
  const porVaga = Number(settings.evals_per_free_slot) || 3;
  const mult = (m) => (m == null ? "—" : `×${num(m, 2)}`);
  const logo = (firm) => `<span class="ic" style="background:${logoBg(firm)}"><span class="lgi">${logoInner(firm)}</span></span>`;
  const weekday = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const longDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const monthName = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const stepHead = (n, title, hint) => `
    <div class="pstep"><span class="pn" aria-hidden="true">${n}</span><h2>${title}</h2><span class="dim">${hint}</span></div>`;

  // --------------------------------------------------------- a semana
  const dias = [];
  for (let i = 0; i < 5; i += 1) {
    const iso = addDays(semana.start, i);
    const no = plan.forecast.filter((f) => f.day === iso);
    dias.push(`<div class="pday${no.length ? " has" : ""}${iso === session ? " now" : ""}">
      <span class="pwd">${weekday(iso).slice(0, 3)}</span>${no.map((f) => `
      <b class="n">${f.amount != null ? money0(f.amount) : "—"}</b><span class="pwho">${esc(f.short)} ${esc(f.firm || "")}</span>`).join("")}</div>`);
  }
  const faltam = g.done == null ? null : Math.max(g.target - g.done, 0);
  const porSaque = plan.forecast.length
    ? plan.forecast.reduce((s, f) => s + (f.amount || 0), 0) / plan.forecast.length : 1800;

  // --------------------------------------------------------- passo 1
  const passo1 = d.missing ? `
    <div class="ptask">
      <span class="pck" aria-hidden="true"></span>
      <span class="ptx"><b>Deposit ${money0(d.missing)} into the hedge account</b>
        <span class="muted">it has ${money0(d.equity)} · today can cost up to ${money0(d.need)}${
          d.lead ? ` (${esc(d.lead.short)} to its payout, plus today's hedge on the others)` : ""}</span></span>
    </div>` : `
    <div class="ptask done">
      <span class="pck" aria-hidden="true">✓</span>
      <span class="ptx"><b>Hedge covered</b>
        <span class="muted">${money0(d.equity)} in the live account · today can cost up to ${money0(d.need)}</span></span>
    </div>`;

  // --------------------------------------------------------- passo 2
  const why = (t) => {
    const partes = [];
    if (t.stage === "eval") partes.push("Passes the evaluation if it hits.");
    if (t.payoutNet != null && t.stage !== "eval") partes.push(`Payout of ~${money0(t.payoutNet)} at the end of the cycle.`);
    if (t.payoutNet != null && t.stage === "eval") partes.push(`Then the funded account pays ~${money0(t.payoutNet)} on its first cycle.`);
    if (t.costToPayout != null) partes.push(`Hedge still to spend to the payout: ${money0(t.costToPayout)}.`);
    if (t.hedge != null) partes.push(`If today hits, the live side loses ~${money0(t.hedge)}.`);
    if (t.note) partes.push(esc(t.note));
    return partes.join(" ");
  };
  const STAGE_WORD = { Eval: "evaluation", Farm: "farm", "Big trade": "big trade" };
  const linhas = plan.trades.map((t, i) => `
    <button class="prow${t.done ? " done" : ""}" type="button" data-row="${i}" aria-expanded="false">
      ${logo(t.firm)}
      <span class="ptx"><b>${esc(t.short)} <em>${esc(t.firm || "")} · ${esc(t.label.replace(/^(Eval|Farm|Big trade)/,
        (m) => STAGE_WORD[m]).toLowerCase())}</em></b>${t.done ? `<span class="muted">traded today</span>` : ""}${
        t.alert ? `<span class="muted">${esc(t.alert)}</span>` : ""}</span>
      <span class="ptgt n">${t.target != null ? money0(t.target) : "—"}${
        t.stop != null ? `<span class="pstop">stop ${money0(t.stop)}</span>` : ""}</span>
      <span class="pmx n">${mult(t.multiplier)}</span>
    </button>
    <div class="pwhy" hidden>${why(t)}</div>`).join("");
  const passo2 = plan.trades.length ? `
    <div class="phead"><span></span><span>Account</span><span class="r">Target</span><span class="c">Hedge</span></div>${linhas}`
    : `<div class="pquiet">No account to trade today.</div>`;

  // --------------------------------------------------------- passo 3
  const amanha = addDays(session, 1);
  const fecha = plan.trades.find((t) => t.stage === "farm" && !t.done
    && plan.forecast.some((f) => f.challengeId === t.challengeId && f.day === amanha));
  const passo3 = plan.payouts.length ? plan.payouts.map((p) => `
    <div class="ptask${p.done ? " done" : ""}">
      <span class="pck" aria-hidden="true">${p.done ? "✓" : ""}</span>
      ${logo(p.firm)}
      <span class="ptx"><b>${esc(p.short)} · request the payout</b>
        <span class="muted">${esc(p.firm || "")} · cycle closed${p.amount != null ? ` · ~${money0(p.amount)} expected` : ""}</span></span>
      <button class="btn${p.done ? " ghost" : ""}" type="button" data-check="${esc(p.key)}" data-done="${p.done ? 1 : 0}">${
        p.done ? "Undo" : "Requested"}</button>
    </div>`).join("")
    : `<div class="pquiet">Nothing to request yet.${fecha
      ? ` ${esc(fecha.short)} closes its cycle with today's trade — it shows up here tomorrow.` : ""}</div>`;
  const passo3b = plan.decisions.map((x) => `
    <div class="ptask${x.done ? " done" : ""}">
      <span class="pck" aria-hidden="true">${x.done ? "✓" : ""}</span>
      ${logo(x.firm)}
      <span class="ptx"><b>${esc(x.short)} · burn it, or keep going</b>
        <span class="muted">${esc(x.why)}${x.nextBig ? ` · the next cycle starts with a ${money0(x.nextBig)} trade` : ""}</span></span>
      <button class="btn${x.done ? " ghost" : ""}" type="button" data-check="${esc(x.key)}" data-done="${x.done ? 1 : 0}">${
        x.done ? "Undo" : "Decided"}</button>
    </div>`).join("");

  // --------------------------------------------------------- passo 4
  const totalCompra = plan.buys.reduce((s, b) => s + (b.cost || 0), 0);
  const cg = plan.cashGuard;
  // A compra que o caixa segura: o Plan diz quanto falta liberar em vez de
  // sugerir comprometer mais do que o teto que o dono escolheu.
  const espera = !cg.held ? ""
    : cg.free <= 0
      ? `Wait — the hedge already committed to the payouts is ${money0(cg.committed)}, ${
          money0(-cg.free)} over your ${num(cg.pct, 0)}% line (${money0(cg.limit)} of ${money0(cg.cash)}).`
        + " It frees up as payouts land and evaluations end."
      : `${cg.held} more wait for cash — ${money0(cg.free)} left under your ${num(cg.pct, 0)}% line, an evaluation`
        + ` commits ~${money0(cg.cheapest)} of hedge to its 1st payout.`;
  const passo4 = (plan.buys.map((b) => `
    <div class="ptask">
      <span class="pck" aria-hidden="true"></span>
      ${logo(b.firm)}
      <span class="ptx"><b>${esc(b.firm)}${b.plan ? ` ${esc(b.plan)}` : ""} × ${b.n}</b>
        <span class="muted">${esc(b.why)}${b.price != null ? ` · ~${money0(b.price)} each` : ""}</span></span>
      <span class="ptgt n">${b.cost != null ? money0(b.cost) : "—"}</span>
    </div>`).join("") + (espera ? `<div class="pquiet">${esc(espera)}</div>` : ""))
    || `<div class="pquiet">Every funded slot is covered — nothing to buy.</div>`;

  render(`
    <div class="tool">
      <h2>Plan</h2>
      <span class="hint">what to do today · ${weekday(session)}, ${longDay(session)}</span>
    </div>
    <div class="plan-top">
      <div class="panel pgoal">
        <h2>${monthName(g.month)} <span class="dim">profit in hand</span></h2>
        <div class="pbig n${g.done < 0 ? " neg" : ""}">${money0(g.done)} <span class="dim">of ${money0(g.target)}</span></div>
        <div class="bar2"><i class="ok" style="--w:${g.pct ?? 0}%"></i></div>
        <div class="muted">+${money0(g.payouts)} payouts · ${money0(g.costs)} evaluations · ${
          g.hedge < 0 ? "" : "+"}${money0(g.hedge)} hedge</div>
        <div class="muted">${faltam <= 0 ? "Goal reached."
          : `About ${Math.ceil(faltam / porSaque)} payouts away. ${w.expectedThis} on the way this week.`}</div>
      </div>
      <div class="panel pweek">
        <h2>This week <span class="dim">${w.payouts} of ${w.goal} payouts</span></h2>
        <div class="pdays">${dias.join("")}</div>
        <div class="muted">Only funded accounts already on farm days count. Each payout lands the trading day after its cycle closes.</div>
      </div>
    </div>
    <div class="panel pstepbox">${stepHead(1, "Before trading", "the hedge account must cover everything today can cost")}${passo1}</div>
    <div class="panel pstepbox">${stepHead(2, "Trade", "target goes in NinjaTrader · multiplier goes in the Copyator · a row ticks itself when the account trades")}${passo2}</div>
    <div class="panel pstepbox">${stepHead(3, "Request payouts", "as soon as a cycle closes · mark it when you ask the firm")}${passo3}${passo3b}</div>
    <div class="panel pstepbox">${stepHead(4, "Buy", `to fill the free funded slots · ${money0(cg.committed)} of ${
      money0(cg.limit)} committed (${num(cg.pct, 0)}% of ${money0(cg.cash)})${
      totalCompra ? ` · ~${money0(totalCompra)} today` : ""}`)}${passo4}</div>
    <details class="padjust">
      <summary><span>Goal ${money0(g.target)} a month · ${w.goal} payouts a week · ${porVaga} evaluations per free slot · ${
        num(cg.pct, 0)}% of cash max committed</span><b>Adjust ›</b></summary>
      <div class="pset">
        <label>Goal a month <input class="inp n" id="pg-goal" type="number" min="0" step="100" value="${g.target}"></label>
        <label>Payouts a week <input class="inp n" id="pg-week" type="number" min="1" step="1" value="${w.goal}"></label>
        <label>Evaluations per free slot <input class="inp n" id="pg-slot" type="number" min="1" step="1" value="${porVaga}"></label>
        <label>Max committed, % of cash <input class="inp n" id="pg-cap" type="number" min="5" max="100" step="5" value="${num(cg.pct, 0)}"></label>
        <span class="muted">Rules by firm — farm day, burn after N payouts, max funded — live in Setup → Firms.</span>
      </div>
    </details>`);

  view.querySelectorAll("[data-row]").forEach((b) => {
    b.onclick = () => {
      const aberto = b.getAttribute("aria-expanded") === "true";
      b.setAttribute("aria-expanded", String(!aberto));
      b.nextElementSibling.hidden = aberto;
    };
  });
  view.querySelectorAll("[data-check]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        const marcar = b.dataset.done !== "1";
        await guard(() => save.planCheck(plan.session, b.dataset.check, marcar));
        // O coletor transforma este check no aviso de saque para a contabilidade.
        if (marcar && state.accounting && b.dataset.check.startsWith("payout:")) {
          toast("The accounting office gets a WhatsApp notice in a minute");
        }
        renderPlan();
      } catch {
        b.disabled = false;
      }
    };
  });
  const salvar = (id, coluna, ler) => {
    const el = document.getElementById(id);
    el.onchange = async () => {
      await guard(() => save.settings({ [coluna]: ler(el.value) }), "Saved");
      renderPlan();
    };
  };
  salvar("pg-goal", "goal_profit", (v) => (v === "" ? null : Number(v)));
  salvar("pg-week", "goal_payouts_week", (v) => Math.max(1, Number(v) || 2));
  salvar("pg-slot", "evals_per_free_slot", (v) => Math.max(1, Number(v) || 3));
  salvar("pg-cap", "max_committed_pct", (v) => Math.min(100, Math.max(5, Number(v) || 60)));
}

function addDays(iso, n) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ router

// ------------------------------------------------------------ aba Accounting
//
// O que o escritorio recebe e de onde saiu: o livro-caixa do mes (compras,
// ativacoes, reembolsos, saques e depositos na corretora, com o sinal da
// carteira), a fila de envios com o texto que foi, e a configuracao do
// WhatsApp. Os numeros vem da view accounting_moves -- a mesma do Excel.

const MOVE_LABEL = {
  cost: "Evaluation purchase", activation: "Funded activation", refund: "Refund",
  payout: "Payout received", fee: "Payout transfer fee", deposit: "Hedge deposit",
  withdrawal: "Hedge withdrawal", adjustment: "Broker adjustment",
  card_topup: "Kaze card top-up", direct_purchase: "Purchase paid from the wallet",
  transfer_out: "Transfer out", transfer_in: "Transfer in",
};
const OUTBOX_LABEL = { sent: ["funded", "sent"], manual: ["closed", "sent by hand"],
  staged: ["passed", "ready — press Enter"],
  pending: ["passed", "pending"], failed: ["failed", "failed"], cancelled: ["closed", "cancelled"] };

function monthShift(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

function moveDescription(m) {
  const size = m.account_size ? ` ${Math.round(Number(m.account_size) / 1000)}k` : "";
  const conta = m.account ? `, conta final ${m.account}` : "";
  const firm = m.firm || "";
  const plan = m.plan ? ` ${m.plan}` : "";
  switch (m.kind) {
    case "cost": return `Compra de avaliação ${firm}${plan}${size}${conta}`;
    case "activation": return `Ativação da conta funded ${firm}${plan}${size}${conta}`;
    case "refund": return `Reembolso ${firm}${conta}`;
    case "payout": return m.gross_amount && Number(m.split_pct) < 100
      ? `Saque de lucro ${firm}${conta} — certificado US$ ${Number(m.gross_amount).toFixed(2)}, split da mesa ${100 - Number(m.split_pct)}%`
      : `Saque de lucro ${firm}${conta}`;
    case "fee": return `Taxa de transferência do saque ${firm}${conta} (não abate a nota)`;
    case "deposit": return `Depósito na conta de hedge ${firm}${conta}`;
    case "withdrawal": return `Saque da conta de hedge ${firm}${conta}`;
    case "card_topup": return "Recarga do cartão Kaze Pay para compra de contas de prop firm";
    case "direct_purchase": return `Compra de conta de prop firm paga direto da carteira ${firm}${conta}`.trim();
    case "transfer_out": return `Transferência enviada para ${firm}`.trim();
    case "transfer_in": return `Transferência recebida de ${firm}`.trim();
    default: return `${m.kind} ${firm}${conta}`;
  }
}

function movesCsv(moves) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["Data", "Tipo", "Entrada (US$)", "Saída (US$)", "Prop firm / corretora", "Plano",
    "Conta", "Descrição", "Observação"];
  const rows = moves.map((m) => {
    const v = Number(m.amount) || 0;
    return [m.occurred_on, MOVE_LABEL[m.kind] || m.kind, v > 0 ? v.toFixed(2) : "",
      v < 0 ? (-v).toFixed(2) : "", m.firm || "", m.plan || "", m.account || "",
      moveDescription(m), m.note || ""].map(cell).join(";");
  });
  return [head.map(cell).join(";"), ...rows].join("\r\n");
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function renderAccounting() {
  if (state.accounting === undefined) state.accounting = await load.accountingSettings();
  const s = state.accounting;
  if (!s) {
    render(`<div class="panel"><h2>Accounting</h2><div class="panel-body">
      <p class="muted" style="margin:0">Not set up for this account.</p></div></div>`);
    return;
  }
  const hoje = new Date().toISOString().slice(0, 10);
  const month = state.acctMonth || hoje.slice(0, 7);
  const since = `${monthShift(hoje.slice(0, 7), -11)}-01`;
  // Carteira do CNPJ cadastrada (0098): o livro e o extrato dela, lido da
  // blockchain pelo coletor. Sem carteira, os lancamentos do tracker.
  const carteiras = await load.wallets().catch(() => []);
  const carteira = carteiras.find((w) => w.role === "company") || null;
  const ateMes = `${monthShift(hoje.slice(0, 7), 1)}-01`;
  const [todos, outbox, notas, excluidas] = await Promise.all([
    carteira
      ? load.companyLedger(since, ateMes).then((xs) => xs.map((m) => ({ ...m,
        included: !s.notify_since || String(m.occurred_on) >= s.notify_since })))
      : load.accountingMoves(since, ateMes),
    load.accountingOutbox(new Date(Date.now() - 180 * 864e5).toISOString()).catch(() => []),
    load.invoices().catch(() => []),
    load.excludedAccounts().catch(() => [])]);

  // Meses com movimento, mais o corrente: o seletor nunca aponta para o vazio.
  const porMes = new Map();
  for (const m of todos) {
    const k = String(m.occurred_on).slice(0, 7);
    if (!porMes.has(k)) porMes.set(k, []);
    porMes.get(k).push(m);
  }
  if (!porMes.has(hoje.slice(0, 7))) porMes.set(hoje.slice(0, 7), []);
  const meses = [...porMes.keys()].sort().reverse();
  const moves = porMes.get(month) || [];
  // A contabilidade comeca em `notify_since`: o que veio antes fica na lista,
  // apagado, e fora dos totais, do .csv e do Excel que o escritorio recebe.
  // A view ja decidiu (`included`): conta excluida (0087) > excecao da linha
  // (0081) > data.
  const desde = s.notify_since || "";
  const pelaData = (m) => !desde || String(m.occurred_on) >= desde;
  const daEmpresa = (m) => m.included !== false;
  const vis = moves.filter(daEmpresa);
  const out = vis.filter((m) => Number(m.amount) < 0);
  const inn = vis.filter((m) => Number(m.amount) > 0);
  const soma = (xs) => xs.reduce((t, m) => t + Math.abs(Number(m.amount) || 0), 0);
  const conta = (xs, kind) => xs.filter((m) => m.kind === kind).length;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const telefone = String(s.whatsapp_phone || "").replace(/^(\d{2})(\d{2})(\d{4,5})(\d{4})$/, "+$1 $2 $3-$4");

  // Por que a linha esta fora dos livros, na ordem em que a view decide.
  // `kind_excluded` (0097): o tipo nao vai para a contabilidade -- compra,
  // ativacao e a conta de hedge sao do bolso dele, nao da PJ.
  const motivo = (m) => (m.unidentified ? "who is this?"
    : daEmpresa(m) ? ""
    : carteira ? `before ${day(desde)}`
    : m.account_excluded ? "account excluded"
    : m.kind_excluded ? "personal"
    : pelaData(m) ? "excluded"
    : `before ${day(desde)}`);
  const KIND_WORD = { cost: "evaluation", activation: "activation", refund: "refund", payout: "payout",
    fee: "payout fee", deposit: "hedge deposit", withdrawal: "hedge withdrawal", adjustment: "broker adjustment" };
  const resumoTipos = (xs) => [...new Set(xs.map((m) => m.kind))]
    .map((k) => plural(conta(xs, k), KIND_WORD[k] || k)).join(" · ") || "nothing";
  const pessoais = moves.filter((m) => m.kind_excluded && !daEmpresa(m)).length;
  // A caixinha so seleciona; a barra em cima diz o que fazer com as marcadas.
  const linha = (m) => `<tr${daEmpresa(m) ? "" : ` style="opacity:.45"`}>
    <td>${carteira ? "" : `<input type="checkbox" data-sel="${esc(m.move_id)}" aria-label="select this row">`}</td>
    <td class="n">${day(m.occurred_on)}</td>
    <td>${esc(MOVE_LABEL[m.kind] || m.kind)}${motivo(m)
      ? ` <span class="badge closed" style="margin-left:6px">${esc(motivo(m))}</span>` : ""}</td>
    <td>${esc(m.firm || "—")}${m.plan ? ` <span class="dim">${esc(m.plan)}${
      m.account_size ? ` ${Math.round(Number(m.account_size) / 1000)}k` : ""}</span>` : ""}</td>
    <td class="n">${esc(m.account || "—")}</td>
    <td class="n ${signClass(m.amount)}" style="text-align:right">${money(m.amount)}</td>
    <td class="muted">${esc(m.note || "")}${m.unidentified && m.counterparty
      ? ` <button class="btn ghost" type="button" data-name-addr="${esc(m.counterparty)}" style="height:22px;padding:0 8px;font-size:11px">Name it…</button>`
      : ""}</td>
  </tr>${m.unidentified && m.counterparty ? `<tr class="xbody" data-name-form="${esc(m.counterparty)}" hidden><td colspan="7">
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <span class="muted n">${esc(m.counterparty)}</span>
        <label>It is <select class="inp" data-name-kind="${esc(m.counterparty)}">
          <option value="card_topup">a card top-up (Kaze) — buys accounts</option>
          <option value="purchase">a prop firm / account purchase</option>
          <option value="transfer">a transfer (exchange, own account, friend)</option>
          <option value="payer">someone who pays me (firm, payout service)</option></select></label>
        <label>Name <input class="inp" data-name-label="${esc(m.counterparty)}" type="text" placeholder="e.g. Kaze Pay, Binance" style="width:220px"></label>
        <button class="btn" type="button" data-name-save="${esc(m.counterparty)}">Save</button>
      </div></td></tr>` : ""}`;

  const envio = (r) => {
    const [cls, label] = OUTBOX_LABEL[r.status] || ["closed", r.status];
    const acoes = [];
    if (r.status === "pending" || r.status === "failed") {
      acoes.push(`<button class="btn ghost" type="button" data-outbox="${r.id}" data-act="retry">Retry</button>`,
        `<button class="btn ghost" type="button" data-outbox="${r.id}" data-act="manual">Sent by hand</button>`);
    }
    if (r.status === "staged") {
      acoes.push(`<button class="btn ghost" type="button" data-outbox="${r.id}" data-act="manual">Sent</button>`,
        `<button class="btn ghost" type="button" data-outbox="${r.id}" data-act="retry">Prepare again</button>`);
    }
    if (r.file_path) acoes.push(`<button class="btn ghost" type="button" data-xlsx="${esc(r.file_path)}">Excel</button>`);
    if (r.body) acoes.push(`<button class="btn ghost" type="button" data-body="${r.id}">Text</button>`);
    return `<tr>
      <td class="n">${esc(r.ref || `#${r.id}`)}</td>
      <td>${esc(noticeWhat(r))}</td>
      <td class="n muted">${esc(stamp(r.sent_at || r.created_at))}</td>
      <td class="wrap"><span class="badge ${cls}">${esc(label)}</span>${r.last_error && r.status !== "sent"
        ? `<span class="muted" style="margin-left:8px">${esc(noticeWhy(r))}</span>` : ""}</td>
      <td style="text-align:right;white-space:nowrap">${acoes.join(" ")}</td>
    </tr>${r.body ? `<tr class="xbody" data-body-of="${r.id}" hidden><td colspan="5"><pre>${esc(r.body)}</pre></td></tr>` : ""}`;
  };

  // A nota de cada saque: o coletor monta (tomador, competencia, USD pos-split,
  // PTAX, R$, descricao); aqui ele corrige competencia/referencia, marca
  // emitida com numero, chave e PDF, ou pula.
  const brlFmt = (v) => (v == null ? "—"
    : `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const ptaxFmt = (v) => (v == null ? "—" : Number(v).toFixed(4).replace(".", ","));
  const NF_BADGE = { todo: ["passed", "to issue"], issued: ["funded", "issued"], skipped: ["closed", "skipped"] };
  const nfRow = (r) => {
    const [cls, label] = NF_BADGE[r.status] || ["closed", r.status];
    const ce = r.cash_events || {};
    const editavel = r.status === "todo";
    const acoes = [];
    if (editavel) {
      acoes.push(`<button class="btn" type="button" data-nf-issued="${r.id}">Issued…</button>`,
        `<button class="btn ghost" type="button" data-nf-skip="${r.id}">Skip</button>`);
    }
    if (r.status === "skipped") acoes.push(`<button class="btn ghost" type="button" data-nf-reopen="${r.id}">Reopen</button>`);
    if (r.file_path) acoes.push(`<button class="btn ghost" type="button" data-xlsx="${esc(r.file_path)}">PDF</button>`);
    return `<tr${r.status === "skipped" ? ` style="opacity:.5"` : ""}>
      <td class="n">${r.nf_number ? `NFS-e ${esc(r.nf_number)}` : `#${r.id}`}</td>
      <td><b class="bright">${esc(r.taker_name || "—")}</b>${r.taker_address
        ? `<div class="muted" style="font-size:11px">${esc(r.taker_address)}</div>`
        : `<div class="muted" style="font-size:11px">address missing — Setup › Firms</div>`}
        <div class="muted" style="font-size:11px">received ${day(ce.occurred_on)} · wallet ${money(ce.amount)}</div>${
          ce.proof_path
            ? `<div class="muted" style="font-size:11px;margin-top:2px">proof <button class="btn ghost" type="button" data-xlsx="${esc(ce.proof_path)}" style="height:22px;padding:0 8px;font-size:11px">${esc(ce.proof_path.split("/").pop())}</button></div>`
            : editavel ? `<div data-nf-proof="${r.id}" data-ce="${ce.id}" style="margin-top:4px"></div>` : ""}</td>
      <td class="n">${editavel
        ? `<input class="inp n" type="date" data-nf-competence="${r.id}" value="${esc(r.competence)}" style="width:150px"
             title="date on the firm's invoice/certificate — PTAX and R$ follow it on the next collector cycle">`
        : day(r.competence)}</td>
      <td class="n" style="text-align:right">${money(r.usd)}<div class="muted" style="font-size:11px">${ptaxFmt(r.ptax)} → ${brlFmt(r.brl)}</div></td>
      <td class="wrap"><code style="font-size:11px">${esc(r.description || "")}</code>${editavel
        ? `<div><input class="inp" placeholder="invoice / certificate no." data-nf-ref="${r.id}" value="${esc(r.invoice_ref || "")}" style="width:220px;margin-top:4px;font-size:12px"></div>`
        : ""}${r.nf_key ? `<div class="muted" style="font-size:11px">key ${esc(r.nf_key)}</div>` : ""}</td>
      <td class="wrap"><span class="badge ${cls}">${esc(label)}</span>${r.issued_on
        ? `<span class="muted" style="margin-left:8px">${day(r.issued_on)}</span>` : ""}</td>
      <td style="text-align:right;white-space:nowrap">${acoes.join(" ")}</td>
    </tr>${editavel ? `<tr class="xbody" data-nf-form="${r.id}" hidden><td colspan="7">
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label>NFS-e number <input class="inp n" data-nf-number="${r.id}" type="text" style="width:90px"></label>
        <label>Access key <input class="inp n" data-nf-key="${r.id}" type="text" style="width:300px"></label>
        <label>Issued on <input class="inp n" data-nf-date="${r.id}" type="date" value="${hoje}"></label>
        <label>PDF <input data-nf-pdf="${r.id}" type="file" accept="application/pdf"></label>
        <button class="btn" type="button" data-nf-save="${r.id}">Save</button>
      </div></td></tr>` : ""}`;
  };
  const porEmitir = notas.filter((r) => r.status === "todo").length;

  const maquinas = [...new Set([...(state.machines || []), s.sender_machine].filter(Boolean))];
  render(`
    <div class="tool">
      <h2>Accounting</h2>
      <span class="hint">what the office gets · WhatsApp to <b>${esc(s.contact_name || "—")}</b> ${esc(telefone)} · sent from <b>${esc(s.sender_machine || "—")}</b></span>
      <span class="right">
        <select class="inp" id="acct-month" aria-label="Month" style="height:36px;padding:0 30px 0 12px;font-size:12.5px;border-radius:10px">${
          meses.map((k) => `<option value="${k}"${k === month ? " selected" : ""}>${monthLabel(`${k}-01`)}</option>`).join("")}</select>
        <button class="btn ghost" type="button" id="acct-csv"${vis.length ? "" : " disabled"}>Download .csv</button>
      </span>
    </div>
    <div class="plan-top">
      <div class="panel pgoal">
        <h2>Out of the wallet <span class="dim">${monthLabel(`${month}-01`)}</span></h2>
        <div class="pbig n neg">${money0(soma(out))}</div>
        <div class="muted">${esc(resumoTipos(out))}</div>
      </div>
      <div class="panel pweek">
        <h2>Into the wallet <span class="dim">net ${money0(soma(inn) - soma(out))}</span></h2>
        <div class="pbig n pos">${money0(soma(inn))}</div>
        <div class="muted">${esc(resumoTipos(inn))}</div>
      </div>
    </div>
    <div class="panel">
      <h2>Ledger <span class="dim">one row per wallet movement · the office gets this as Excel on the 2nd-to-last day of the month${
        desde ? ` · from ${esc(day(desde))} on` : ""}${carteira
          ? ` · statement of the company wallet ${esc(carteira.address.slice(0, 6))}…${esc(carteira.address.slice(-4))} (USDC, Ethereum + Arbitrum), read by the collector${
            carteira.synced_at ? ` · synced ${esc(stamp(carteira.synced_at))}` : ""}${carteira.sync_error ? ` · <b class="neg">last read failed</b>` : ""}`
          : `${pessoais ? ` · ${plural(pessoais, "personal row")} (purchases, hedge account) stay out` : ""} · tick rows to exclude them or their whole account`}</span></h2>
      <div class="acct-bar" id="acct-bar" hidden>
        <b id="acct-sel-n">0 selected</b>
        <button class="btn" type="button" data-sel-act="accounts" title="every movement of these accounts — purchase, activation, payouts and fees, including the ones still to come — stays out of the totals, the .csv, the office's Excel, the invoices and the payout notices">Exclude account</button>
        <button class="btn ghost" type="button" data-sel-act="rows" title="only the ticked rows; a payout and its transfer fee go out together">Exclude rows only</button>
        <button class="btn ghost" type="button" data-sel-act="include" title="back in the books; an excluded account comes back whole">Put back</button>
        <button class="btn ghost" type="button" data-sel-act="clear">Clear</button>
      </div>
      ${excluidas.length && !carteira ? `<div class="acct-out"><span class="muted">Accounts out of the books:</span>${
        excluidas.map((x) => `<span class="acct-chip">${esc(x.label || x.account_key)}<button type="button" data-unexclude="${
          esc(x.account_key)}" data-label="${esc(x.label || x.account_key)}" title="put back in the books" aria-label="put ${
          esc(x.label || x.account_key)} back in the books">×</button></span>`).join("")}</div>` : ""}
      <div class="scroll"><table class="dt">
        <thead><tr><th style="width:34px"><input type="checkbox" id="acct-sel-all" aria-label="select every row of the month"${
          moves.length && !carteira ? "" : " disabled"}></th><th>Date</th><th>What</th><th>Firm · plan</th><th>Account</th><th style="text-align:right">Amount</th><th>Note</th></tr></thead>
        <tbody>${moves.map(linha).join("") || `<tr><td colspan="7">${empty("nothing this month")}</td></tr>`}</tbody>
      </table></div>
    </div>
    <div class="panel">
      <h2>Invoices <span class="dim">one NFS-e per payout · the collector fills in taker, competence, USD after the split, PTAX and R$ · you issue it on the portal${
        porEmitir ? ` · <b class="bright">${porEmitir} to issue</b>` : ""}</span></h2>
      <div class="scroll"><table class="dt">
        <thead><tr><th>NF</th><th>Taker</th><th>Competence</th><th style="text-align:right">USD · PTAX → R$</th><th>Description · ref</th><th>Status</th><th></th></tr></thead>
        <tbody>${notas.map(nfRow).join("") || `<tr><td colspan="7">${empty("no payouts in the books yet")}</td></tr>`}</tbody>
      </table></div>
    </div>
    <div class="panel">
      <h2>Sent to the office <span class="dim">payout notices as they are requested · the monthly Excel · retry or close by hand what did not go</span></h2>
      <div class="scroll"><table class="dt">
        <thead><tr><th>Ref</th><th>What</th><th>When</th><th>Status</th><th></th></tr></thead>
        <tbody>${outbox.map(envio).join("") || `<tr><td colspan="5">${empty("nothing sent yet")}</td></tr>`}</tbody>
      </table></div>
    </div>
    <details class="padjust">
      <summary><span>${s.enabled ? "On" : "Off"} · ${esc(s.company_name || "—")} · report at ${s.report_hour ?? 18}h on the 2nd-to-last day · notices since ${esc(day(s.notify_since))}</span><b>Settings ›</b></summary>
      <div class="pset">
        <label>WhatsApp (digits, with country code) <input class="inp n" id="ac-phone" type="text" inputmode="numeric" value="${esc(s.whatsapp_phone || "")}"></label>
        <label>Contact name in WhatsApp <input class="inp" id="ac-contact" type="text" value="${esc(s.contact_name || "")}"></label>
        <label>Sends from <select class="inp" id="ac-machine">${maquinas.map((m) => `<option value="${esc(m)}"${m === s.sender_machine ? " selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
        <label>Company <input class="inp" id="ac-company" type="text" value="${esc(s.company_name || "")}"></label>
        <label>Wallet, as the office knows it <input class="inp" id="ac-wallet" type="text" value="${esc(s.wallet_label || "")}" style="width:240px"></label>
        <label>Report hour (São Paulo) <input class="inp n" id="ac-hour" type="number" min="0" max="23" step="1" value="${s.report_hour ?? 18}"></label>
        <label>Notices since <input class="inp n" id="ac-since" type="date" value="${esc(s.notify_since || "")}"></label>
        <label title="what goes to the office's totals, .csv and Excel. Purchases, activations, refunds and the hedge account are yours (CPF), not the company's — they stay in the ledger, greyed out; 'Put back' brings a single row in">Office gets <select class="inp" id="ac-kinds">
          <option value="payout,fee"${String(s.book_kinds || "") === "payout,fee" ? " selected" : ""}>payouts and their fees (company only)</option>
          <option value=""${s.book_kinds ? "" : " selected"}>every wallet movement</option></select></label>
        <label>Enabled <select class="inp" id="ac-on"><option value="1"${s.enabled ? " selected" : ""}>yes</option><option value="0"${s.enabled ? "" : " selected"}>no</option></select></label>
        <label title="where the 'invoice ready' notice goes — your own number, not the office">My WhatsApp (digits) <input class="inp n" id="ac-self-phone" type="text" inputmode="numeric" value="${esc(s.self_phone || "")}"></label>
        <label title="optional: the collector also accepts your number as the chat title">My chat title <input class="inp" id="ac-self-contact" type="text" value="${esc(s.self_contact || "")}" style="width:120px"></label>
        <label title="the office sends it every month; it goes in the NFS-e 'approximate taxes' field">Simples rate (%) <input class="inp n" id="ac-simples" type="number" min="0" max="100" step="0.01" value="${s.simples_rate ?? ""}" style="width:90px"></label>
        <label>…for month <input class="inp n" id="ac-simples-month" type="month" value="${esc(s.simples_rate_month || "")}"></label>
        <span class="muted">The collector never sends: when the PC has been idle for a minute it opens the chat in the WhatsApp tab of this PC's Edge, checks the title (the contact name exactly, or the number), pastes the text into the empty field and stops — you press Enter (the monthly Excel waits in the preview with the message as caption). A chat with a draft of yours is left alone. The sending PC needs the screen unlocked and a WhatsApp tab open and logged in in Edge.</span>
      </div>
    </details>`);

  document.getElementById("acct-month").onchange = (e) => { state.acctMonth = e.target.value; renderAccounting(); };
  document.getElementById("acct-csv").onclick = () =>
    downloadBlob(new Blob(["﻿" + movesCsv(vis)], { type: "text/csv;charset=utf-8" }),
      `${(s.company_name || "HS Labs").replace(/\s+/g, "-")}-movimentos-${month}.csv`);
  view.querySelectorAll("[data-xlsx]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        const blob = await guard(() => load.accountingFile(b.dataset.xlsx));
        downloadBlob(blob, b.dataset.xlsx.split("/").pop());
      } finally {
        b.disabled = false;
      }
    };
  });
  view.querySelectorAll("[data-body]").forEach((b) => {
    b.onclick = () => {
      const row = view.querySelector(`[data-body-of="${b.dataset.body}"]`);
      if (row) row.hidden = !row.hidden;
    };
  });
  // Endereco desconhecido na carteira do CNPJ: ele diz o que e, o coletor
  // reclassifica no proximo ciclo (ate 10 min) e o Excel do mes sai com o nome.
  view.querySelectorAll("[data-name-addr]").forEach((b) => {
    b.onclick = () => {
      const f = view.querySelector(`[data-name-form="${b.dataset.nameAddr}"]`);
      if (f) f.hidden = !f.hidden;
    };
  });
  view.querySelectorAll("[data-name-save]").forEach((b) => {
    b.onclick = async () => {
      const addr = b.dataset.nameSave;
      const label = view.querySelector(`[data-name-label="${addr}"]`).value.trim();
      if (!label) return toast("Give it a name");
      const kind = view.querySelector(`[data-name-kind="${addr}"]`).value;
      await guard(() => save.walletCounterparty({ address: addr, kind, label }),
        "Saved — the collector relabels it within 10 minutes");
      renderAccounting();
    };
  });
  // Selecao do livro-caixa: marca as linhas e a barra diz o que fazer.
  const porId = new Map(moves.map((m) => [m.move_id, m]));
  const sel = new Set();
  const bar = document.getElementById("acct-bar");
  const selAll = document.getElementById("acct-sel-all");
  const acaoBtn = (act) => bar.querySelector(`[data-sel-act="${act}"]`);
  const marcadas = () => [...sel].map((id) => porId.get(id)).filter(Boolean);
  const atualizaBarra = () => {
    const xs = marcadas();
    bar.hidden = !xs.length;
    document.getElementById("acct-sel-n").textContent = `${xs.length} selected`;
    acaoBtn("accounts").disabled = !xs.some((m) => m.account_key && !m.account_excluded);
    acaoBtn("rows").disabled = !xs.some(daEmpresa);
    acaoBtn("include").disabled = !xs.some((m) => !daEmpresa(m));
    selAll.checked = moves.length > 0 && xs.length === moves.length;
    selAll.indeterminate = xs.length > 0 && xs.length < moves.length;
  };
  const marca = (cb, on) => {
    cb.checked = on;
    if (on) sel.add(cb.dataset.sel);
    else sel.delete(cb.dataset.sel);
  };
  view.querySelectorAll("[data-sel]").forEach((cb) => {
    cb.onchange = () => {
      marca(cb, cb.checked);
      atualizaBarra();
    };
  });
  selAll.onchange = () => {
    view.querySelectorAll("[data-sel]").forEach((cb) => marca(cb, selAll.checked));
    atualizaBarra();
  };
  // Nome da conta para a lista de excluidas: mesa e os finais de todas as
  // contas do challenge que aparecem no livro (avaliacao / funded).
  const rotuloConta = (key) => {
    const xs = todos.filter((m) => m.account_key === key);
    const finais = [...new Set(xs.map((m) => m.account).filter(Boolean))].join(" / ");
    return [xs[0]?.firm, finais].filter(Boolean).join(" ") || key;
  };
  // A excecao da linha vai pelo `override_id`: taxa e saque andam juntos.
  const excecao = (m) => m.override_id || m.move_id;
  const afetadas = (ids, dentro) => moves.filter((m) => ids.includes(excecao(m)) && daEmpresa(m) === dentro).length;
  bar.querySelectorAll("[data-sel-act]").forEach((b) => {
    b.onclick = async () => {
      const act = b.dataset.selAct;
      const xs = marcadas();
      if (act === "clear") {
        view.querySelectorAll("[data-sel]").forEach((cb) => marca(cb, false));
        atualizaBarra();
        return;
      }
      bar.querySelectorAll("button").forEach((x) => { x.disabled = true; });
      try {
        if (act === "accounts") {
          const keys = [...new Set(xs.filter((m) => m.account_key && !m.account_excluded).map((m) => m.account_key))];
          await save.excludeAccounts(keys.map((k) => ({ account_key: k, label: rotuloConta(k) })));
          toast(`${plural(keys.length, "account")} out of the books — what they post later stays out too`);
        } else if (act === "rows") {
          const dentro = xs.filter(daEmpresa);
          // Depois da data ela entraria: grava a excecao. Antes da data ela so
          // estava dentro por excecao: apagar devolve a regra, que a deixa fora.
          const gravar = [...new Set(dentro.filter(pelaData).map(excecao))];
          const apagar = [...new Set(dentro.filter((m) => !pelaData(m)).map(excecao))];
          const n = afetadas([...gravar, ...apagar], true);
          await save.accountingOverrides(gravar, false);
          await save.accountingOverrides(apagar, null);
          toast(`${plural(n, "row")} out of the books`);
        } else if (act === "include") {
          // Desfaz o motivo que a linha mostra: conta excluida volta a conta
          // inteira (cada linha dela volta a sua regra); linha excluida, ou
          // antes da data, entra.
          const fora = xs.filter((m) => !daEmpresa(m));
          const keys = [...new Set(fora.filter((m) => m.account_excluded).map((m) => m.account_key))];
          // Linha fora pelo tipo (0097) so entra com excecao gravada: apagar a
          // excecao a devolveria a regra do tipo, que a deixa fora.
          const linhas = fora.filter((m) => !m.account_excluded);
          const apagar = [...new Set(linhas.filter((m) => pelaData(m) && !m.kind_excluded).map(excecao))];
          const gravar = [...new Set(linhas.filter((m) => !pelaData(m) || m.kind_excluded).map(excecao))];
          const n = afetadas([...apagar, ...gravar], false);
          await save.includeAccounts(keys);
          await save.accountingOverrides(apagar, null);
          await save.accountingOverrides(gravar, true);
          toast([keys.length ? `${keys.map(rotuloConta).join(", ")} back in the books` : "",
            n ? `${plural(n, "row")} back in the books` : ""].filter(Boolean).join(" · "));
        }
        renderAccounting();
      } catch (err) {
        toast(`Error: ${err.message}`);
        atualizaBarra();
        bar.querySelectorAll("[data-sel-act=clear]").forEach((x) => { x.disabled = false; });
      }
    };
  });
  view.querySelectorAll("[data-unexclude]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await save.includeAccounts([b.dataset.unexclude]);
        toast(`${b.dataset.label} back in the books`);
        renderAccounting();
      } catch (err) {
        toast(`Error: ${err.message}`);
        b.disabled = false;
      }
    };
  });
  // Saque gravado sem comprovante: cola aqui e o saque recebe o bruto do
  // certificado, a data e o numero; a nota, competencia e referencia. Com uma
  // caixa so na aba, o Ctrl+V em qualquer lugar dela serve; com varias, clica
  // na caixa da linha e cola.
  const nfProofHosts = [...view.querySelectorAll("[data-nf-proof]")];
  nfProofHosts.forEach((host) => {
    const nota = notas.find((r) => String(r.id) === host.dataset.nfProof) || {};
    const ce = nota.cash_events || {};
    mountProofZone(host, {
      compact: true,
      pasteTarget: nfProofHosts.length === 1 ? view : null,
      // Grava na hora, sem botao: o Ctrl+V fora da caixa pergunta de qual saque e.
      confirmPaste: (file) => confirm(`Attach ${file?.name && file.name !== "image.png" ? file.name : "the pasted image"} `
        + `as the proof of ${nota.taker_name || "this payout"}, received ${day(ce.occurred_on)}, wallet ${money(ce.amount)}?`),
      onRead: async (r, file) => {
        try {
          const patch = { proof_date: r.date || null, proof_ref: r.ref || null,
            proof_path: await save.proofFile(proofFileName(nota.taker_name, `ce${ce.id}`, ce.occurred_on, file), file) };
          // O bruto e o do comprovante: e dele que sai a nota. Antes so avisava
          // a diferenca e o bruto chutado (liquido ÷ split) ia para a NF. Rise
          // traz o valor pago, ja depois do split (grossFromProof). Abaixo do
          // que caiu na carteira nao grava: o banco recusa e e leitura errada.
          const split = (await load.payoutMove(ce.id))?.split_pct;
          const net = Number(ce.amount);
          const lido = grossFromProof(r, split);
          const antes = ce.gross_amount != null ? Number(ce.gross_amount) : null;
          if (lido != null && lido >= net && (antes == null || Math.abs(lido - antes) >= 0.005)) {
            patch.gross_amount = lido;
          }
          await save.cashProof(ce.id, patch);
          const gross = patch.gross_amount ?? antes;
          const avisos = [];
          if (r.amount == null) avisos.push(`could not read the amount — gross stays ${money(antes)}`);
          else if (lido == null) avisos.push(`no split set for this firm — gross stays ${money(antes)}`);
          else if (lido < net) avisos.push(`it reads ${money(lido)}, below the ${money(net)} received — gross kept at ${money(antes)}, check the file`);
          else if (patch.gross_amount != null && antes != null) avisos.push(`gross ${money(antes)} → ${money(lido)}`);
          const teto = netAboveNote(net, gross, split);
          if (teto != null) {
            avisos.push(`net received ${money(net)} is above certificate × split = ${money(teto)} — fix "Net received" on the challenge to what landed`);
          }
          const alerta = teto != null || (lido != null && lido < net);
          toast(`Proof saved${avisos.length ? ` — ${avisos.join("; ")}` : ""}. USD and R$ update on the next collector cycle`,
            alerta ? 12000 : 6000);
          renderAccounting();
        } catch (err) {
          toast(`Error: ${err.message}`, 8000);
        }
      },
    });
  });
  view.querySelectorAll("[data-nf-competence]").forEach((el) => {
    el.onchange = async () => {
      if (!el.value) return;
      await guard(() => save.invoice(el.dataset.nfCompetence, { competence: el.value }),
        "Saved — PTAX and R$ update on the next collector cycle");
    };
  });
  view.querySelectorAll("[data-nf-ref]").forEach((el) => {
    el.onchange = async () => {
      await guard(() => save.invoice(el.dataset.nfRef, { invoice_ref: el.value.trim() || null }),
        "Saved — the description updates on the next collector cycle");
    };
  });
  view.querySelectorAll("[data-nf-issued]").forEach((b) => {
    b.onclick = () => {
      const row = view.querySelector(`[data-nf-form="${b.dataset.nfIssued}"]`);
      if (row) row.hidden = !row.hidden;
    };
  });
  view.querySelectorAll("[data-nf-save]").forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.nfSave;
      const q = (attr) => view.querySelector(`[${attr}="${id}"]`);
      const numero = q("data-nf-number").value.trim();
      if (!numero) return toast("Enter the NFS-e number");
      b.disabled = true;
      try {
        const file = q("data-nf-pdf").files[0];
        const patch = { status: "issued", nf_number: numero, nf_key: q("data-nf-key").value.trim() || null,
          issued_on: q("data-nf-date").value || hoje };
        if (file) patch.file_path = await save.invoiceFile(`${patch.issued_on}-NFSe-${numero.padStart(4, "0")}.pdf`, file);
        const salvo = await guard(() => save.invoice(id, patch), "Invoice saved");
        if (salvo) renderAccounting();
        else b.disabled = false;
      } catch (err) {
        toast(`Error: ${err.message}`);
        b.disabled = false;
      }
    };
  });
  view.querySelectorAll("[data-nf-skip],[data-nf-reopen]").forEach((b) => {
    b.onclick = async () => {
      const skip = b.dataset.nfSkip != null;
      b.disabled = true;
      await guard(() => save.invoice(skip ? b.dataset.nfSkip : b.dataset.nfReopen,
        skip ? { status: "skipped", notes: "skipped in the panel" } : { status: "todo", notes: null }),
        skip ? "Skipped" : "Back to issue");
      renderAccounting();
    };
  });
  view.querySelectorAll("[data-outbox]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      const retry = b.dataset.act === "retry";
      try {
        await guard(() => (retry ? save.outboxRetry : save.outboxManual)(Number(b.dataset.outbox)),
          retry ? "Back in the queue" : "Marked as sent by hand");
      } catch {
        b.disabled = false;
        return;
      }
      refreshAccounting();
      renderAccounting();
    };
  });
  const salvar = (id, patchDe, okMessage = "Saved") => {
    const el = document.getElementById(id);
    el.onchange = async () => {
      const salvo = await guard(() => save.accountingSettings(patchDe(el.value)), okMessage);
      if (salvo) state.accounting = salvo;
      renderAccounting();
    };
  };
  salvar("ac-phone", (v) => ({ whatsapp_phone: v.replace(/\D/g, "") }));
  salvar("ac-contact", (v) => ({ contact_name: v.trim() || null }));
  salvar("ac-machine", (v) => ({ sender_machine: v || null }));
  salvar("ac-company", (v) => ({ company_name: v.trim() || null }));
  salvar("ac-wallet", (v) => ({ wallet_label: v.trim() || null }));
  salvar("ac-hour", (v) => ({ report_hour: Math.min(23, Math.max(0, Number(v) || 18)) }));
  salvar("ac-since", (v) => ({ notify_since: v || hoje }));
  salvar("ac-kinds", (v) => ({ book_kinds: v ? v.split(",") : null }),
    "Saved — totals, .csv and the next Excel follow it");
  salvar("ac-self-phone", (v) => ({ self_phone: v.replace(/\D/g, "") || null }));
  salvar("ac-self-contact", (v) => ({ self_contact: v.trim() || null }));
  salvar("ac-simples", (v) => ({ simples_rate: v === "" ? null : Number(v) }));
  salvar("ac-simples-month", (v) => ({ simples_rate_month: v || null }));
  // Ligar e "a partir de hoje": o que foi pedido ou gasto enquanto estava
  // desligado nao vira aviso nem entra no Excel.
  salvar("ac-on", (v) => (v === "1" ? { enabled: true, notify_since: hoje } : { enabled: false }),
    "Saved — notices and the Excel start today");
}

const RENDERERS = {
  overview: renderOverview,
  challenges: renderChallenges,
  plan: renderPlan,
  unassigned: renderUnassigned,
  config: renderConfig,
  accounting: renderAccounting,
  issues: renderIssues,
};

function renderNav() {
  if (!state.email) { document.getElementById("nav").innerHTML = ""; const m = document.getElementById("mtabs"); if (m) m.innerHTML = ""; return; }
  renderTabs(PAGES.filter((p) => p.id !== "accounting" || state.accounting).map((p) => ({
    id: p.id, label: p.label,
    count: p.id === "issues" ? state.openIssues : p.id === "config" ? state.pendingSetup : 0,
  })), state.page, go);
}

// Uma tela por vez: duas trocas rapidas (toque duplo, "voltar" do navegador)
// deixavam a mais lenta pintar por cima da que a pessoa pediu por ultimo.
let goBusy = false, goNext = null;
async function go(page) {
  if (goBusy) { goNext = page; return; }
  goBusy = true;
  state.page = page;
  location.hash = page;
  renderNav();
  render(loader());
  try {
    await RENDERERS[page]();
    placePill();
  } catch (err) {
    render(`<div class="panel"><h2>Failed</h2><div class="panel-body">
      <p class="muted" style="margin:0">${esc(err.message)}</p>
    </div></div>`);
  } finally {
    goBusy = false;
    if (goNext) { const n = goNext; goNext = null; if (n !== state.page) go(n); }
  }
}

// Relógio do cabeçalho. Um segundo é a granularidade certa para o que ele
// mostra e o custo é um innerHTML minúsculo.
setInterval(() => { const utc = document.getElementById("utc"); if (utc) utc.textContent = new Date().toISOString().slice(11, 19); }, 1000);
document.getElementById("dateLine").textContent = new Date().toLocaleDateString("en-US", { weekday: "long" }) + " · session closes 17:00 NY";

/**
 * Recarrega quando há versão nova publicada.
 *
 * O deploy versiona os módulos (`?v=<hash>`), então o JS novo sempre chega --
 * mas o index.html que aponta para ele vem do GitHub Pages com `max-age=600`.
 * Sem isto, por até dez minutos depois de publicar o navegador segue servindo o
 * HTML antigo e a correção "não aparece", mesmo estando no ar.
 */
async function checkForUpdate() {
  const mine = new URL(import.meta.url).searchParams.get("v");
  if (!mine) return; // rodando local, sem versão carimbada

  try {
    const html = await fetch(new URL(location.pathname, location.origin), {
      cache: "no-store",
    }).then((r) => r.text());
    const live = html.match(/app\.js\?v=([a-f0-9]+)/)?.[1];
    if (!live || live === mine) return;

    // Uma recarga por versão: se ainda divergir depois disso o problema é
    // outro, e recarregar em laço deixaria o app inutilizável.
    if (sessionStorage.getItem("tracking:reloaded") === live) return;
    sessionStorage.setItem("tracking:reloaded", live);
    location.reload();
  } catch {
    // Offline ou bloqueado: seguir com o que já está carregado.
  }
}

checkForUpdate();
setInterval(checkForUpdate, 5 * 60 * 1000);

// Quem `boot` ja desenhou. `boot` refaz a tela inteira, entao so pode rodar
// quando muda a PESSOA -- nunca quando muda so o token.
let bootedFor;

/**
 * Quais máquinas existem nesta conta.
 *
 * Antes de desenhar o menu, de propósito: o seletor só aparece com duas
 * máquinas ou mais, e ele não pode nascer errado e se corrigir na frente de
 * quem está olhando. Falha de rede aqui não pode derrubar o login -- sem
 * lista, o painel mostra tudo, que é o que ele sempre fez.
 */
async function loadMachines(ownerId) {
  try {
    state.machines = machineNames(await load.machines(ownerId));
  } catch {
    state.machines = [];
  }
  // Máquina desinstalada (ou renomeada) some da lista: o filtro salvo no
  // navegador apontaria para nada e a tela ficaria vazia sem explicação.
  if (state.machine && !state.machines.includes(state.machine)) setMachineQuiet(ALL);
}

function setMachineQuiet(next) {
  state.machine = next || ALL;
  try {
    localStorage.setItem(MACHINE_KEY, state.machine);
  } catch {
    // Sem armazenamento: vale enquanto a aba estiver aberta.
  }
}

async function boot() {
  const user = await currentUser();
  bootedFor = user?.id ?? null;
  if (!user) {
    // Zera o estado: sem isto a ilha continua mostrando quem acabou de sair.
    state.email = "";
    state.totals = { pnl: null, challenges: null };
    state.openIssues = 0;
    state.tradedToday = null;
    state.accounting = undefined;
    renderNav();
    renderStatus();
    refreshAccounting();
    return renderLogin();
  }
  state.email = user.email ?? "";
  renderStatus();
  await loadMachines(user.id);
  renderNav();
  refreshIssueCount();
  refreshAccounting();
  // O cartao do perfil: tema e foto vem do banco (a mesma escolha em todo PC);
  // o navegador guarda uma copia para pintar certo antes da resposta.
  let prefs = {};
  try { prefs = await load.settings(); } catch { prefs = {}; }
  initProfile({
    email: state.email,
    role: "",
    machines: state.machines, machine: state.machine, onMachine: setMachine,
    theme: prefs.theme || null, photo: prefs.avatar_data || null,
    onTheme: (k) => save.settings({ theme: k }).catch(() => {}),
    onPhoto: (u) => save.settings({ avatar_data: u }).catch(() => {}),
    onPassword: changePassword,
    onSignOut: async () => { await signOut(); location.reload(); },
  });
  load.isAdmin().then((ok) => { state.isAdmin = ok; const r = document.getElementById("profRole"); if (r) r.textContent = ok ? "admin" : "trader"; }).catch(() => {});
  initTabsHover();
  startPulse();
  const initial = location.hash.slice(1);
  await go(RENDERERS[initial] ? initial : "overview");
  // Link digitado ou botao "voltar": a tela segue o hash. `go()` escreve o
  // mesmo hash que ja esta ativo, e por isso nao entra em laco.
  addEventListener("hashchange", () => {
    const p = location.hash.slice(1);
    if (RENDERERS[p] && p !== state.page) go(p);
  });
  // Primeira vez nesta conta: a apresentacao guiada. So depois dela o aviso
  // do que falta cadastrar, porque o <dialog> ficaria por cima do tour.
  const tourBtn = document.getElementById("tourAgain");
  if (tourBtn) tourBtn.onclick = () => startTour({ email: state.email });
  if (!prefs.tour_seen_at) {
    await startTour({ email: state.email });
    save.settings({ tour_seen_at: new Date().toISOString() }).catch(() => {});
  }
  // Depois da primeira tela, de propósito: o aviso do que falta cadastrar não
  // pode atrasar o que a pessoa entrou para ver.
  checkPending();
}

// --------------------------------------------------------------------- pulso
//
// O painel nao tem realtime: a cada 20 s ele compara um retrato leve do banco
// com o anterior e transforma a diferenca em eventos -- trade fechada, perna
// pareada, conta aprovada ou estourada. Entre duas notificacoes ha um silencio
// minimo de 10 s; o que chegar antes espera na fila. Fills e heartbeats nao
// avisam: vao so para o feed da Overview.
const PULSE_MS = 20 * 1000;
const SILENCE_MS = 10 * 1000;
let pulseTimer = 0, lastSnap = null, lastNotified = 0;
const queue = [];

function startPulse() {
  clearInterval(pulseTimer);
  pulseTimer = setInterval(pulse, PULSE_MS);
  setTimeout(pulse, 4000);
}

async function pulse() {
  if (!state.email || document.hidden) return;
  let snap;
  try {
    const [sessao, journal, contas] = await Promise.all([load.tradedToday(), load.journal(), load.accounts()]);
    const shortOf = new Map(contas.map((a) => [a.id, accountShort(a.login_or_name)]));
    snap = {
      accts: new Set(contas.map((a) => a.id)),
      trades: new Map(sessao.map((r) => [r.account_id, { n: Number(r.trades_today || 0), open: Boolean(r.open_now), short: shortOf.get(r.account_id) }])),
      ch: new Map(journal.map((c) => [c.id, { status: c.status, total: Number(c.total_pnl || 0), hedge: Number(c.lost_hedging || 0), acct: (c.account_ids || "").split("/").pop().trim(), firm: c.firm, trades: Number(c.trade_count || 0) }])),
    };
  } catch {
    return;   // offline ou RLS: proximo pulso
  }
  if (lastSnap) {
    for (const [id, now] of snap.trades) {
      const before = lastSnap.trades.get(id);
      if (before && now.n > before.n) pushEvent({ kind: "fill", acc: now.short, title: `${now.short} · ${now.n - before.n} trade${now.n - before.n > 1 ? "s" : ""} closed`, tag: "fill", color: "#67E8F9" });
      else if (before && now.open && !before.open) pushEvent({ kind: "fill", acc: now.short, title: `${now.short} · position open`, tag: "open", color: "#67E8F9" });
    }
    // Conta nova (cadastro automatico, ou feita em outro aparelho): avisa e
    // redesenha a aba, senao o Plan so a mostrava depois de trocar de aba.
    const novas = [...snap.ch].filter(([id]) => !lastSnap.ch.has(id));
    for (const [, now] of novas) {
      pushEvent({ kind: "new", acc: now.acct, ic: "+", title: `${now.acct} registered`, sub: `${now.firm} · it's in the Plan now`, tag: "new", color: "#67E8F9" });
    }
    if (novas.length || [...snap.accts].some((id) => !lastSnap.accts.has(id))) redrawPending = true;
    for (const [id, now] of snap.ch) {
      const before = lastSnap.ch.get(id);
      if (!before) continue;
      if (now.status !== before.status) {
        if (now.status === "passed") pushEvent({ kind: "passed", acc: now.acct, ic: "✓", title: `${now.acct} passed · awaiting activation`, sub: `${now.firm} · the firm releases the funded account next`, tag: "passed", color: "#FBBF24" });
        else if (now.status === "failed") pushEvent({ kind: "blown", acc: now.acct, ic: "✕", title: `${now.acct} blown`, sub: `${now.firm} · drawdown room ≤ 0 · marked failed`, amt: now.total - before.total || null, tag: "blown", color: "#FF5A6A" });
        else if (now.status === "funded") pushEvent({ kind: "banked", acc: now.acct, ic: "$", title: `${now.acct} is funded`, sub: `${now.firm} · the hedge keeps running on the new account`, tag: "funded", color: "#4ADE80" });
      } else if (now.trades > before.trades && now.hedge !== before.hedge) {
        const d = now.total - before.total;
        pushEvent({ kind: "paired", acc: now.acct, ic: "⇄", title: `${now.acct} paired with live`, sub: `${now.firm} · ${now.trades - before.trades} trade${now.trades - before.trades > 1 ? "s" : ""} · hedge ${money0(now.hedge - before.hedge)}`, amt: Math.round(d) || null, tag: "paired", color: d < 0 ? "#FF5A6A" : "#4ADE80" });
      }
    }
  }
  lastSnap = snap;
  if (redrawPending) redrawIfIdle();
  refreshAccounting();
}

// Redesenha a aba aberta sem apagar o que ele esta preenchendo: com campo em
// foco, valor digitado e nao salvo, ou dialogo aberto, espera o proximo pulso.
const REDRAW_PAGES = ["plan", "challenges", "overview"];
let redrawPending = false;
function redrawIfIdle() {
  if (!REDRAW_PAGES.includes(state.page)) { redrawPending = false; return; }
  const campos = [...view.querySelectorAll("input, textarea, select")];
  const sujo = campos.some((el) => el.tagName === "SELECT"
    ? [...el.options].some((o) => o.selected !== o.defaultSelected)
    : (el.type === "checkbox" || el.type === "radio") ? el.checked !== el.defaultChecked
      : el.value !== el.defaultValue);
  if (goBusy || modal.open || sujo || campos.includes(document.activeElement)) return;
  redrawPending = false;
  RENDERERS[state.page]().then(placePill).catch(() => {});
}

// Voltou para a aba do painel: confere na hora, sem esperar os 20 s.
document.addEventListener("visibilitychange", () => { if (!document.hidden) pulse(); });

function pushEvent(ev) {
  ev.when = new Date().toISOString().slice(11, 16);
  state.feed.unshift(ev);
  state.feed.length = Math.min(state.feed.length, 30);
  paintFeed();
  if (ev.kind === "fill") return;
  queue.push(ev);
  drainQueue();
}

function drainQueue() {
  if (!queue.length) return;
  const wait = SILENCE_MS - (Date.now() - lastNotified);
  if (wait > 0) { setTimeout(drainQueue, wait); return; }
  lastNotified = Date.now();
  cascade(queue.shift());
  if (queue.length) setTimeout(drainQueue, SILENCE_MS);
}

/** O evento atravessa a tela: conta acende, braco de liquido, ilha, abas. */
function cascade(ev) {
  const color = ev.color;
  islandSay(`${ev.acc} · ${ev.tag}${ev.amt != null ? " " + (ev.amt > 0 ? "+" : "−") + "$" + Math.abs(ev.amt) : ""}`);
  const row = state.page === "overview" ? document.querySelector(`#accList .acc[data-id="${CSS.escape(ev.acc)}"]`) : null;
  const arrive = () => {
    fieldEvent(ev, color);
    notify(ev);
    const hero = document.getElementById("heroN");
    if (ev.amt && hero) { deltaChip(hero, ev.amt); hero.style.color = ev.amt > 0 ? "var(--mint)" : "#FFB3BB"; setTimeout(() => { hero.style.color = ""; }, 420); }
    // os numeros de verdade: redesenha a tela quando a animacao terminar
    setTimeout(() => { if (state.page === "overview") renderOverview(); }, 2600);
  };
  if (!row) { setTimeout(arrive, 300); return; }
  landOn(row, color);
  const r = row.getBoundingClientRect();
  burst(r.left + r.width - 40, r.top + r.height / 2, color, 10);
  const box = fieldBox();
  setTimeout(() => blob({ box, ex: fieldExit(ev.acc), pill: row.querySelector(".lotp") || row, ev, color, done: arrive }), 240);
}

/** As duas ultimas linhas do feed, sem redesenhar a Overview inteira. */
function paintFeed() {
  const log = document.getElementById("log");
  if (!log) return;
  const rows = [...log.querySelectorAll(".ev")], before = rows.map((n) => n.getBoundingClientRect().top);
  const ev = state.feed[0];
  log.insertAdjacentHTML("afterbegin", `<div class="ev in" style="--c:${ev.color}"><span class="ic"></span><span class="tx"><b>${esc(ev.title)}</b></span>${
    ev.amt != null ? `<span class="amt n">${ev.amt > 0 ? "+" : "−"}$${Math.abs(Math.round(ev.amt))}</span>` : ""}<span class="tag">${esc(ev.tag)}</span><span class="t">${esc(ev.when)}</span></div>`);
  rows.forEach((n, i) => { const d = before[i] - n.getBoundingClientRect().top; if (d) n.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 600, easing: "cubic-bezier(.2,.8,.2,1)" }); });
  log.querySelectorAll(".ev").forEach((n, i) => { if (i >= 2 && !n.classList.contains("bye")) { n.classList.add("bye"); setTimeout(() => n.remove(), 320); } });
  const card = document.getElementById("cFeed");
  if (card) { card.classList.remove("land"); void card.offsetWidth; card.classList.add("land"); }
}

// `onAuthStateChange` dispara em TODO evento de auth, nao so login e logout. E
// o supabase-js, com autoRefreshToken ligado, revalida a sessao quando a aba
// volta a ficar visivel: sair da aba e voltar emitia TOKEN_REFRESHED, `boot`
// rodava, `go()` redesenhava a secao e o cadastro que estava sendo preenchido
// ia junto -- sem nada para salvar, porque formulario aberto nao e estado.
// Renovar token nao muda nada na tela; o supabase-js ja usa o token novo nas
// queries seguintes sozinho.
supabase.auth.onAuthStateChange((_event, session) => {
  const uid = session?.user?.id ?? null;
  if (uid === bootedFor) return;
  bootedFor = uid;
  boot();
});
boot();
