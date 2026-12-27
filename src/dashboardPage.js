'use strict';

const PAGE = String.raw`<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Marina v1.0.0 — own-first MCP host</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%234f8cff'/%3E%3Cpath d='M16 6v20M10 12h12M8 20c2 4 5 6 8 6s6-2 8-6' fill='none' stroke='white' stroke-width='2.4' stroke-linecap='round'/%3E%3C/svg%3E">
<style>
:root{
  color-scheme:dark;
  --bg:#0a1018;
  --bg-2:#0d1520;
  --panel:#111b29;
  --panel-2:#142132;
  --panel-3:#19293e;
  --fg:#e9eff7;
  --fg-2:#c7d2e1;
  --muted:#8798ad;
  --line:#213146;
  --line-2:#2c415b;
  --accent:#5b93ff;
  --accent-2:#82adff;
  --accent-soft:rgba(91,147,255,.14);
  --accent-line:rgba(91,147,255,.42);
  --ok:#3ecf8e;
  --ok-soft:rgba(62,207,142,.12);
  --warn:#e3b341;
  --warn-soft:rgba(227,179,65,.12);
  --bad:#ff6b6b;
  --bad-soft:rgba(255,107,107,.12);
  --shadow-sm:0 1px 2px rgba(0,0,0,.25);
  --shadow:0 18px 44px rgba(0,0,0,.28);
  --topbar-bg:rgba(10,16,24,.82);
  --code-bg:#08101a;
  --code-fg:#cfe0f5;
  --radius:16px;
  --radius-sm:10px;
  --radius-xs:7px;
  --font:"Inter","Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif;
  --mono:"JetBrains Mono","Cascadia Code",ui-monospace,Consolas,monospace;
}
html[data-theme="light"]{
  color-scheme:light;
  --bg:#f3f6fb;
  --bg-2:#ffffff;
  --panel:#ffffff;
  --panel-2:#f8fafd;
  --panel-3:#eef3fa;
  --fg:#0f172a;
  --fg-2:#334155;
  --muted:#64748b;
  --line:#dfe7f1;
  --line-2:#cbd5e1;
  --accent:#2563eb;
  --accent-2:#1d4ed8;
  --accent-soft:rgba(37,99,235,.09);
  --accent-line:rgba(37,99,235,.35);
  --ok:#15803d;
  --ok-soft:rgba(21,128,61,.1);
  --warn:#a16207;
  --warn-soft:rgba(161,98,7,.1);
  --bad:#dc2626;
  --bad-soft:rgba(220,38,38,.09);
  --shadow-sm:0 1px 2px rgba(15,23,42,.06);
  --shadow:0 18px 40px rgba(15,23,42,.08);
  --topbar-bg:rgba(255,255,255,.86);
  --code-bg:#f1f5fb;
  --code-fg:#1e293b;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{
  margin:0;
  font:14px/1.5 var(--font);
  color:var(--fg);
  background:
    radial-gradient(1100px 700px at 88% -12%, rgba(91,147,255,.12), transparent 58%),
    radial-gradient(900px 600px at -5% 100%, rgba(62,207,142,.06), transparent 55%),
    var(--bg);
  -webkit-font-smoothing:antialiased;
  text-rendering:optimizeLegibility;
}
::selection{background:var(--accent-soft);color:var(--fg)}
a{color:var(--accent-2);text-decoration:none}
a:hover{text-decoration:underline}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer}
button:disabled{opacity:.55;cursor:not-allowed}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}
.hidden{display:none!important}
.muted{color:var(--muted)}
.small{font-size:12px}
.skip-link{position:fixed;left:12px;top:-60px;z-index:100;background:var(--accent);color:#fff;padding:8px 14px;border-radius:8px;transition:top .2s}
.skip-link:focus{top:12px}

/* App shell */
.app{display:flex;min-height:100vh}
.sidebar{
  position:fixed;inset:0 auto 0 0;width:260px;z-index:45;
  display:flex;flex-direction:column;
  background:linear-gradient(180deg,var(--bg-2),var(--bg));
  border-right:1px solid var(--line);
  padding:18px 14px 14px;
}
.brand{display:flex;align-items:center;gap:11px;padding:4px 8px 18px;border-bottom:1px solid var(--line);margin-bottom:14px}
.brand-mark{
  width:38px;height:38px;border-radius:11px;flex:none;
  display:grid;place-items:center;color:#fff;
  background:linear-gradient(135deg,#4f8cff,#2b6fe6 60%,#1d4ed8);
  box-shadow:0 8px 20px rgba(59,130,246,.35),inset 0 1px 0 rgba(255,255,255,.25);
}
.brand-name{font-size:17px;font-weight:750;letter-spacing:-.015em;line-height:1.15}
.brand-sub{font-size:11px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:165px}
.nav{flex:1;overflow:auto;padding:2px 4px 10px;display:flex;flex-direction:column;gap:2px}
.nav-group{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.09em;color:var(--muted);padding:14px 10px 6px}
.nav-group:first-child{padding-top:4px}
.nav-link{
  display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;
  color:var(--fg-2);font-weight:520;font-size:13.5px;text-decoration:none;
  border:1px solid transparent;transition:background .15s,color .15s,border-color .15s;
}
.nav-link:hover{background:var(--panel);color:var(--fg);text-decoration:none}
.nav-link.active{background:var(--accent-soft);color:var(--fg);border-color:var(--accent-line);box-shadow:inset 3px 0 0 var(--accent)}
.nav-link svg{flex:none;opacity:.85}
.nav-link.active svg{color:var(--accent-2);opacity:1}
.nav-lock-sections .section{display:none}
.nav-lock-sections .section.nav-open{display:flex;flex-direction:column}
.nav-badge{margin-left:auto;font-size:10.5px;color:var(--muted);background:var(--panel);border:1px solid var(--line);padding:1px 6px;border-radius:99px}
.sidebar-foot{border-top:1px solid var(--line);padding:12px 8px 2px;display:grid;gap:6px}
.local-badge{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--fg-2);font-weight:560}
.dot{width:8px;height:8px;border-radius:99px;background:var(--muted);display:inline-block;flex:none}
.dot.ok{background:var(--ok);box-shadow:0 0 0 3px var(--ok-soft)}
.dot.bad{background:var(--bad);box-shadow:0 0 0 3px var(--bad-soft)}
.dot.warn{background:var(--warn);box-shadow:0 0 0 3px var(--warn-soft)}
.shell{margin-left:260px;flex:1;min-width:0;display:flex;flex-direction:column}
.topbar{
  position:sticky;top:0;z-index:30;display:flex;align-items:center;gap:10px;
  padding:10px 22px;min-height:62px;
  background:var(--topbar-bg);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  border-bottom:1px solid var(--line);
}
.menu-btn{display:none}
.crumbs{display:flex;align-items:center;gap:7px;min-width:0;font-size:13px}
.crumb-label{color:var(--muted)}
.crumb-sep{color:var(--line-2)}
.crumbs strong{font-weight:620;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:230px}
.topbar-spacer{flex:1}
.topbar-actions{display:flex;align-items:center;gap:8px;flex-wrap:nowrap}
.search-trigger{
  display:flex;align-items:center;gap:8px;min-width:210px;
  padding:7px 9px 7px 10px;border-radius:9px;border:1px solid var(--line);
  background:var(--panel);color:var(--muted);font-size:12.5px;text-align:left;
  transition:border-color .15s,background .15s;
}
.search-trigger:hover{border-color:var(--line-2);color:var(--fg-2);background:var(--panel-2)}
.search-trigger span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
kbd{
  font-family:var(--mono);font-size:10.5px;color:var(--muted);
  border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;
  padding:1px 5px;background:var(--panel-2);white-space:nowrap;
}
.status-pill,.stats-pill{
  display:inline-flex;align-items:center;gap:6px;padding:5px 9px;border-radius:99px;
  border:1px solid var(--line);background:var(--panel);font-size:12px;color:var(--fg-2);white-space:nowrap;
}
.stats-pill{color:var(--muted);font-variant-numeric:tabular-nums}
.status-dot{width:7px;height:7px;border-radius:99px;background:var(--muted);flex:none}
.status-dot.ok{background:var(--ok);box-shadow:0 0 0 3px var(--ok-soft);animation:pulse 2.4s ease-in-out infinite}
.status-dot.bad{background:var(--bad);box-shadow:0 0 0 3px var(--bad-soft)}
.status-dot.warn{background:var(--warn);box-shadow:0 0 0 3px var(--warn-soft)}
@keyframes pulse{0%,100%{box-shadow:0 0 0 3px var(--ok-soft)}50%{box-shadow:0 0 0 5px rgba(62,207,142,.05)}}
.icon-btn{
  display:inline-grid;place-items:center;width:34px;height:34px;padding:0;
  border-radius:9px;border:1px solid var(--line);background:var(--panel);color:var(--fg-2);
  transition:background .15s,border-color .15s,color .15s;
}
.icon-btn:hover{background:var(--panel-3);color:var(--fg);border-color:var(--line-2)}

/* Content */
.content{
  padding:26px clamp(16px,2.8vw,34px) 46px;
  width:100%;max-width:1560px;margin:0 auto;
  display:flex;flex-direction:column;gap:22px;
}
.section{display:flex;flex-direction:column;gap:16px;scroll-margin-top:80px}
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap}
.eyebrow{font-size:11px;font-weight:750;text-transform:uppercase;letter-spacing:.1em;color:var(--accent-2);margin-bottom:5px}
.page-head h1{font-size:clamp(22px,2.2vw,28px);line-height:1.15;letter-spacing:-.025em;margin:0;font-weight:760}
.lead{margin:6px 0 0;color:var(--muted);max-width:720px;font-size:13.5px}
.page-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start}
.grid-2.wide-left{grid-template-columns:minmax(0,1.25fr) minmax(0,.85fr)}
.stack{display:flex;flex-direction:column;gap:18px;min-width:0}

/* Cards */
.card{
  background:linear-gradient(180deg,var(--panel),var(--panel-2));
  border:1px solid var(--line);border-radius:var(--radius);
  box-shadow:var(--shadow-sm);padding:18px 20px;min-width:0;
  position:relative;
}
.card::before{
  content:"";position:absolute;inset:0 0 auto 0;height:1px;border-radius:var(--radius) var(--radius) 0 0;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent);pointer-events:none;
}
html[data-theme="light"] .card::before{background:linear-gradient(90deg,transparent,rgba(255,255,255,.9),transparent)}
.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap}
.card-head h2{
  font-size:13px;font-weight:730;text-transform:uppercase;letter-spacing:.075em;
  color:var(--fg-2);margin:0;
}
.card-sub{color:var(--muted);font-size:12.5px;margin:4px 0 0;line-height:1.45}
.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.ctx-toolbar{flex-wrap:nowrap}
.ctx-toolbar select{min-width:0;flex:1 1 auto}
.ctx-toolbar button{white-space:nowrap;flex-shrink:0}
.inline-msg{font-size:12px;color:var(--muted)}
.callout{
  display:flex;gap:9px;align-items:flex-start;margin-top:14px;padding:10px 12px;border-radius:10px;
  border:1px solid var(--line);background:var(--panel-2);color:var(--muted);font-size:12px;line-height:1.5;
}
.callout b{color:var(--fg-2)}

/* KPI */
.kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:13px}
.kpi{
  display:flex;align-items:center;gap:12px;padding:14px 15px;border-radius:14px;
  border:1px solid var(--line);background:linear-gradient(180deg,var(--panel),var(--panel-2));
  box-shadow:var(--shadow-sm);min-width:0;
}
.kpi-ico{
  width:38px;height:38px;border-radius:11px;flex:none;display:grid;place-items:center;
  background:var(--accent-soft);color:var(--accent-2);border:1px solid var(--accent-line);
}
.kpi-ico.ok{background:var(--ok-soft);color:var(--ok);border-color:transparent}
.kpi-ico.warn{background:var(--warn-soft);color:var(--warn);border-color:transparent}
.kpi-ico.bad{background:var(--bad-soft);color:var(--bad);border-color:transparent}
.kpi-body{min-width:0}
.kpi-label{font-size:11px;font-weight:650;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.kpi-value{font-size:22px;font-weight:750;letter-spacing:-.025em;line-height:1.2;margin-top:1px;font-variant-numeric:tabular-nums}
.kpi-sub{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#kpiExternal{font-size:18px;white-space:nowrap;letter-spacing:-.015em}

/* Buttons and controls */
button,.btn{
  display:inline-flex;align-items:center;justify-content:center;gap:6px;
  padding:7px 12px;border-radius:8px;border:1px solid var(--line-2);
  background:var(--panel-2);color:var(--fg-2);font-weight:560;font-size:12.5px;line-height:1.3;
  transition:background .15s,border-color .15s,color .15s,transform .06s,box-shadow .15s;
  text-decoration:none;white-space:nowrap;
}
button:hover,.btn:hover{background:var(--panel-3);color:var(--fg);border-color:var(--accent-line);text-decoration:none}
button:active{transform:translateY(1px)}
.btn-primary{
  background:linear-gradient(180deg,var(--accent),#3f7ff0);border-color:transparent;color:#fff;
  box-shadow:0 6px 16px rgba(59,130,246,.25),inset 0 1px 0 rgba(255,255,255,.2);
}
.btn-primary:hover{background:linear-gradient(180deg,var(--accent-2),#4f8cff);color:#fff}
.btn-sm{padding:5px 10px;font-size:12px}
.btn-xs{padding:3px 8px;font-size:11.5px;border-radius:7px}
.danger,button.danger,.btn-danger{border-color:rgba(255,107,107,.32);color:var(--bad);background:var(--bad-soft)}
.danger:hover,button.danger:hover,.btn-danger:hover{background:rgba(255,107,107,.18);border-color:var(--bad);color:var(--bad)}
#shutdownBtn{background:var(--bad-soft);color:var(--bad)}
#callBtn{padding:9px 16px;font-weight:650}
#callBtn,#refresh,#projAdd,#modeUse,#ctxUse,#ctxExport,#savePolicy,#saveSecrets,#memSaveBtn,#langSubmit,#globalCfgSave{background:linear-gradient(180deg,var(--accent),#3f7ff0);border-color:transparent;color:#fff;box-shadow:0 6px 16px rgba(59,130,246,.22)}
#callBtn:hover,#refresh:hover,#projAdd:hover,#modeUse:hover,#ctxUse:hover,#ctxExport:hover,#savePolicy:hover,#saveSecrets:hover,#memSaveBtn:hover,#langSubmit:hover,#globalCfgSave:hover{background:linear-gradient(180deg,var(--accent-2),#4f8cff);color:#fff}
#confirmBtn{background:var(--warn-soft);border-color:rgba(227,179,65,.4);color:var(--warn)}
#refresh.spinning svg{animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
input,select,textarea{
  background:var(--code-bg);border:1px solid var(--line);border-radius:8px;
  padding:8px 10px;color:var(--fg);min-height:36px;
  transition:border-color .15s,box-shadow .15s,background .15s;
}
input::placeholder,textarea::placeholder{color:var(--muted);opacity:.85}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
select{appearance:none;background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);background-position:calc(100% - 15px) 52%,calc(100% - 10px) 52%;background-size:5px 5px,5px 5px;background-repeat:no-repeat;padding-right:30px}
textarea{width:100%;min-height:96px;font-family:var(--mono);font-size:12.5px;line-height:1.55;resize:vertical}
input[type="checkbox"]{min-height:0;width:16px;height:16px;accent-color:var(--accent);background:transparent}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.row-actions{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;vertical-align:middle}
.row-actions.nowrap{flex-wrap:nowrap}
.row-actions.end{justify-content:flex-end}
.row-actions .info-btn{margin-left:0}
.row-actions .btn-xs{flex:0 0 auto}
.field-label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:12px 0 6px}
.search-field{position:relative;display:inline-flex;align-items:center}
.search-field svg{position:absolute;left:10px;color:var(--muted);pointer-events:none}
.search-field input{padding-left:32px;min-width:220px}

/* Tables */
.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:12px;background:var(--panel);max-height:430px}
.table-wrap.kv-wrap{max-height:none}
.table-wrap::-webkit-scrollbar,.tool-list::-webkit-scrollbar,pre::-webkit-scrollbar,.nav::-webkit-scrollbar{width:10px;height:10px}
.table-wrap::-webkit-scrollbar-thumb,.tool-list::-webkit-scrollbar-thumb,pre::-webkit-scrollbar-thumb,.nav::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:99px;border:2px solid var(--panel)}
.table-wrap::-webkit-scrollbar-track,.tool-list::-webkit-scrollbar-track,pre::-webkit-scrollbar-track,.nav::-webkit-scrollbar-track{background:transparent}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
th{
  color:var(--muted);font-weight:680;font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;
  background:var(--panel-2);position:sticky;top:0;z-index:1;white-space:nowrap;
}
tbody tr:last-child td{border-bottom:none}
tbody tr:hover{background:rgba(91,147,255,.045)}
td code,th code{font-family:var(--mono);font-size:12px;color:var(--accent-2);background:var(--accent-soft);padding:1px 5px;border-radius:5px}
td button{padding:4px 8px;font-size:11.5px;border-radius:6px}
.kv th{width:190px;text-transform:none;letter-spacing:0;font-size:12px;font-weight:620;background:transparent;position:static;color:var(--muted);border-right:1px solid var(--line)}
.kv td{color:var(--fg);word-break:break-word}
.kv tr:hover{background:transparent}
.badge{
  display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:99px;font-size:11px;
  font-weight:650;border:1px solid var(--line);background:var(--panel-2);color:var(--fg-2);white-space:nowrap;
}
.badge.ok,.ok.badge{color:var(--ok);border-color:rgba(62,207,142,.35);background:var(--ok-soft)}
.badge.bad,.bad.badge{color:var(--bad);border-color:rgba(255,107,107,.35);background:var(--bad-soft)}
.badge.warn,.warn.badge{color:var(--warn);border-color:rgba(227,179,65,.35);background:var(--warn-soft)}
.tag{font-size:11px;color:var(--muted);border:1px solid var(--line);padding:2px 8px;border-radius:99px}

/* Chips and toggles */
.chips{display:inline-flex;gap:7px;flex-wrap:wrap;vertical-align:middle}
.chip{
  display:inline-flex;align-items:center;gap:6px;padding:3px 4px 3px 10px;border-radius:99px;
  border:1px solid var(--line);background:var(--panel-2);font-size:12px;color:var(--fg-2);
  transition:border-color .15s,background .15s;white-space:nowrap;
}
.lang-count{font-variant-numeric:tabular-nums}
.chip-more{border-style:dashed}
.chip:hover{border-color:var(--line-2)}
.chip button{padding:3px 8px;border-radius:99px;border:1px solid transparent;background:transparent;color:var(--fg-2);font-size:11.5px;font-weight:620}
.chip button:hover{background:var(--accent-soft);border-color:var(--accent-line);color:var(--fg)}
.chip-on{border-color:rgba(62,207,142,.32);background:var(--ok-soft)}
.chip-on button{color:var(--ok)}
.chip-off{opacity:.82}
.chip-off button{color:var(--muted)}
.chip-dot{width:6px;height:6px;border-radius:99px;background:var(--muted);flex:none}
.chip-on .chip-dot{background:var(--ok)}
.chip-own{font-size:10.5px;color:var(--accent-2);background:var(--accent-soft);border-radius:99px;padding:1px 6px;font-family:var(--mono)}
.chip button[data-act="lang-remove"]{padding:0 5px;border-radius:99px;background:transparent;border:none;color:var(--muted);font-size:14px;line-height:1.1}
.chip button[data-act="lang-remove"]:hover{color:var(--bad)}
.ext-note{display:block;margin-top:7px;font-size:11.5px}

/* Health list */
.health-list{display:flex;flex-direction:column}
.health-row{display:flex;align-items:center;gap:11px;padding:10px 0;border-bottom:1px solid var(--line)}
.health-row:last-child{border-bottom:none}
.health-ico{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:var(--panel-3);color:var(--accent-2);flex:none;border:1px solid var(--line)}
.health-meta{min-width:0;flex:1}
.health-label{font-size:11px;font-weight:650;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.health-val{font-size:12.5px;color:var(--fg-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.health-issues{margin-top:14px;padding:12px;border:1px solid rgba(255,107,107,.4);background:var(--bad-soft);border-radius:12px}
.health-issues-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.health-issues-head b{font-size:12px;color:var(--bad);text-transform:uppercase;letter-spacing:.06em}
.health-issue{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-top:8px}
.health-issue:first-child{margin-top:0}
.health-issue-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.health-issue-title{font-weight:650;font-size:12.5px}
.health-issue-error{font-family:var(--mono);font-size:11.5px;color:var(--bad);background:var(--code-bg);border:1px solid var(--line);border-radius:7px;padding:7px 9px;margin-bottom:6px;word-break:break-word;white-space:pre-wrap}
.health-issue-fix{font-size:12px;color:var(--fg-2);line-height:1.5;margin-bottom:8px}
.health-issue-fix b{color:var(--fg)}
.health-issue-actions{display:flex;gap:6px;flex-wrap:wrap}
#statusPill{cursor:pointer}
#statusPill:hover{border-color:var(--accent-line);background:var(--panel-2)}

/* Memory and forms */
.panel{background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:13px;margin-bottom:12px}
.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}
.panel textarea{min-height:84px}
.mem-select{min-width:240px}

/* Playground */
.playground{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:16px;align-items:start}
.playground-form,.playground-out{min-width:0}
.tool-controls{display:grid;grid-template-columns:minmax(140px,.55fr) minmax(0,1.45fr);gap:10px;align-items:center}
.tool-controls input,.tool-controls select{width:100%;min-width:0}
.tool-desc{
  margin:11px 0 0;padding:9px 11px;border-radius:9px;border:1px solid var(--line);
  background:var(--panel-2);color:var(--muted);font-size:12.5px;min-height:38px;line-height:1.5;
}
.args-box{min-height:150px}
.playground-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px}
.out-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.out-title{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)}
pre{
  margin:0;white-space:pre-wrap;word-break:break-word;font-family:var(--mono);font-size:12px;line-height:1.55;
  background:var(--code-bg);color:var(--code-fg);border:1px solid var(--line);border-radius:10px;padding:12px;
  max-height:340px;overflow:auto;
}
#callOut{min-height:212px;max-height:430px}
#configView{max-height:300px}
#resOut,#prOut{margin-top:10px;max-height:260px}

/* Toggle tool list */
.tool-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:6px;margin-top:10px;max-height:380px;overflow:auto;padding:2px}
.tool-toggle-row{
  display:flex;align-items:flex-start;gap:9px;padding:8px 10px;border-radius:9px;
  border:1px solid var(--line);background:var(--panel-2);cursor:pointer;font-size:12px;line-height:1.4;
  transition:border-color .15s,background .15s;
}
.tool-toggle-row:hover{border-color:var(--line-2);background:var(--panel-3)}
.tool-toggle-row input{margin-top:2px;flex:none}
.tool-toggle-meta{min-width:0}
.tool-toggle-name{display:block;font-family:var(--mono);font-size:11.5px;color:var(--fg);word-break:break-all}
.tool-toggle-desc{display:block;color:var(--muted);font-size:11px;margin-top:2px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.tool-toggle-row input:disabled{opacity:.5}
.tool-toggle-badges{display:inline-flex;gap:5px;margin-left:6px;vertical-align:middle;flex-wrap:wrap}
.tool-toggle-badges .badge{font-size:10px;padding:1px 6px}

/* Usage bars */
.usage-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;color:var(--muted);font-size:12px}
.bar{background:var(--panel-3);height:8px;border-radius:99px;overflow:hidden;min-width:120px;border:1px solid var(--line)}
.bar-fill{height:100%;border-radius:99px;background:linear-gradient(90deg,var(--accent),#7dd3fc);min-width:3px}
.empty-state{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:14px 0;color:var(--muted);font-size:13px}
.empty-title{color:var(--fg-2);font-weight:600}

/* Modal, palette, toasts */
.modal,.palette{
  position:fixed;inset:0;z-index:80;display:flex;align-items:flex-start;justify-content:center;
  padding:46px 16px 28px;overflow:auto;background:rgba(3,7,14,.68);backdrop-filter:blur(6px);
}
.modal.hidden,.palette.hidden{display:none}
.modal-card,.modalCard{
  width:100%;max-width:980px;background:var(--panel);border:1px solid var(--line-2);
  border-radius:16px;box-shadow:var(--shadow);padding:0;overflow:hidden;
  animation:modalIn .16s ease-out;
}
@keyframes modalIn{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:none}}
.modal-head{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line);background:var(--panel-2)}
.modal-head b{font-size:14px;font-weight:700;flex:1}
#modalBody{padding:16px 18px 18px;max-height:76vh;overflow:auto}
.palette{align-items:flex-start;padding-top:12vh;z-index:90}
.palette-card{
  width:100%;max-width:640px;background:var(--panel);border:1px solid var(--line-2);border-radius:15px;
  box-shadow:var(--shadow);overflow:hidden;animation:modalIn .14s ease-out;
}
.palette-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--line);background:var(--panel-2)}
.palette-head svg{color:var(--muted);flex:none}
#paletteInput{flex:1;border:none;background:transparent;min-height:32px;padding:0;box-shadow:none!important}
#paletteInput:focus{outline:none}
.palette-results{max-height:380px;overflow:auto;padding:6px}
.palette-item{
  width:100%;display:flex;align-items:center;gap:10px;justify-content:flex-start;text-align:left;
  padding:9px 10px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--fg-2);
}
.palette-item:hover,.palette-item.active{background:var(--accent-soft);border-color:var(--accent-line);color:var(--fg)}
.palette-kind{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);border:1px solid var(--line);border-radius:5px;padding:1px 5px;flex:none}
.palette-label{font-size:13px;font-weight:560;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.palette-desc{font-size:11px;color:var(--muted);margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px}
.palette-empty{padding:18px;color:var(--muted);font-size:13px;text-align:center}
.toast-wrap{position:fixed;right:18px;bottom:18px;z-index:100;display:flex;flex-direction:column;gap:8px;max-width:min(360px,calc(100vw - 36px))}
.toast{
  padding:10px 13px;border-radius:10px;border:1px solid var(--line-2);background:var(--panel);
  color:var(--fg);box-shadow:var(--shadow);font-size:12.5px;animation:toastIn .18s ease-out;
}
.toast.ok{border-color:rgba(62,207,142,.45)}
.toast.bad{border-color:rgba(255,107,107,.45)}
.toast.out{opacity:0;transform:translateY(4px);transition:opacity .22s,transform .22s}
@keyframes toastIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}

.footer{padding:16px 22px 24px;color:var(--muted);font-size:11.5px;text-align:center;border-top:1px solid var(--line);margin-top:8px}
.sidebar-backdrop{display:none}

/* Tables/modals helpers */
.section-title{font-size:13px;font-weight:730;text-transform:uppercase;letter-spacing:.075em;color:var(--fg-2);margin:0 0 10px}
.mono{font-family:var(--mono)}
.nowrap{white-space:nowrap}

/* Adapter editor */
.adapter-form{display:flex;flex-direction:column;gap:14px}
.adapter-form-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 13px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2);flex-wrap:wrap}
.adapter-form-id{font-family:var(--mono);font-weight:650;font-size:14px;margin-top:2px}
.adapter-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.form-section{border:1px solid var(--line);border-radius:12px;padding:13px;background:var(--panel-2);min-width:0}
.form-section h3{margin:0 0 10px;font-size:11px;text-transform:uppercase;letter-spacing:.075em;color:var(--muted);font-weight:720}
.form-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.form-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.form-grid-2 input,.form-grid-3 input,.form-grid-3 select,.form-section>input,.form-section>select,.form-section>textarea{width:100%;min-width:0}
.tag-editor{display:flex;flex-direction:column;gap:7px;margin-bottom:4px}
.tag-chips{display:flex;flex-wrap:wrap;gap:6px;min-height:32px;align-items:center;padding:6px 8px;border:1px dashed var(--line-2);border-radius:9px;background:var(--code-bg)}
.tag-chip{display:inline-flex;align-items:center;gap:5px;padding:2px 3px 2px 9px;border-radius:99px;border:1px solid var(--accent-line);background:var(--accent-soft);color:var(--fg);font-family:var(--mono);font-size:11.5px;max-width:100%;word-break:break-all}
.tag-chip button{background:transparent;border:none;color:var(--muted);padding:0 5px;border-radius:99px;font-size:13px;line-height:1.1}
.tag-chip button:hover{color:var(--bad);background:var(--bad-soft)}
.field-help{font-size:11px;color:var(--muted);line-height:1.45}
.env-format{font-size:11px;line-height:1.45;color:var(--muted)}
.env-format .mono{color:var(--accent-2);font-size:10.5px;word-break:break-word}
.env-format-box{margin:10px 0 2px;padding:9px 11px;border:1px solid var(--line);border-radius:9px;background:var(--panel-2);font-size:12px;line-height:1.55;color:var(--fg-2)}
.env-format-box b{color:var(--fg-2)}
.env-format-box .mono{color:var(--accent-2);word-break:break-word}
.info-btn{display:inline-grid;place-items:center;width:18px;height:18px;padding:0;margin-left:4px;border-radius:99px;border:1px solid var(--line-2);background:var(--panel-2);color:var(--muted);font-size:11px;font-weight:750;line-height:1;vertical-align:middle}
.info-btn:hover{border-color:var(--accent-line);background:var(--accent-soft);color:var(--accent-2)}
.env-rows{display:flex;flex-direction:column;gap:7px;margin-bottom:8px}
.env-row{display:grid;grid-template-columns:minmax(120px,.7fr) minmax(140px,1fr) auto;gap:7px;align-items:center}
.env-row input{width:100%;min-width:0}
.switch-inline{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--fg-2);cursor:pointer;white-space:nowrap}
.form-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.adapter-form .form-actions{position:sticky;bottom:-18px;z-index:2;background:var(--panel);padding:10px 0 2px;margin-top:2px;border-top:1px solid var(--line)}
.adapter-modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}
.adapter-guide{display:grid;gap:6px;margin:0 0 12px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel-2);color:var(--muted);font-size:12px;line-height:1.5}
.adapter-guide b{color:var(--fg-2)}
.form-section .field-label:first-of-type{margin-top:0}
.adapter-pick-meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.modalCard.stats-modal{max-width:1240px}
.modalCard.stats-modal #modalBody{max-height:84vh}
.res-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
.res-toolbar .search-field{flex:1;min-width:170px}
.res-toolbar select{max-width:210px}
.res-toolbar label{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);white-space:nowrap}
.res-pager{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
.res-pager .row{gap:6px}
.res-uri{display:block;max-width:310px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.res-name{font-weight:600}
.stats-panel{display:flex;flex-direction:column;gap:16px}
.stats-actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}
.stats-actions button{min-width:126px;background:linear-gradient(180deg,#f2a33a,#e08e22);border-color:transparent;color:#fff;box-shadow:0 6px 14px rgba(224,142,34,.25);font-weight:650}
.stats-actions button:hover{background:linear-gradient(180deg,#ffb84d,#ef9d2f);color:#fff}
.stats-metric-wrap{display:flex;justify-content:center}
.stats-metric{width:min(380px,100%);border-collapse:collapse;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--panel)}
.stats-metric th,.stats-metric td{padding:8px 12px;border-bottom:1px solid var(--line);font-size:12.5px}
.stats-metric thead th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--fg-2);background:var(--panel-2)}
.stats-metric tbody tr:last-child td{border-bottom:none}
.stats-metric tbody td:first-child{color:var(--fg-2)}
.stats-metric tbody td:last-child{text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
.stats-estimator{text-align:center;color:var(--muted);font-size:11.5px;margin-top:-6px}
.stats-pies{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.stats-chart{border:1px solid var(--line);border-radius:12px;background:var(--panel-2);padding:12px;min-width:0}
.stats-chart h4{margin:0 0 8px;text-align:center;font-size:12.5px;font-weight:650;color:var(--fg-2)}
.stats-legend{display:flex;flex-wrap:wrap;gap:6px 11px;justify-content:center;margin-bottom:8px;font-size:11px;color:var(--muted);max-height:110px;overflow-y:auto;padding-right:2px}
.stats-legend span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.stats-swatch{width:9px;height:9px;border-radius:2px;display:inline-block;flex:none}
.stats-canvas{display:block;width:100%;height:auto}
.stats-empty{padding:28px;text-align:center;color:var(--muted);font-size:12.5px}
.stats-more{margin-top:2px;border-top:1px solid var(--line);padding-top:10px}
.stats-more summary{cursor:pointer;color:var(--muted);font-size:12px;font-weight:600}
.stats-more .table-wrap{margin-top:10px}
@media (max-width:900px){.stats-pies{grid-template-columns:1fr}}

/* Responsive */
@media (max-width:1180px){
  .search-trigger{min-width:40px;padding:7px 9px}
  .search-trigger span{display:none}
  .stats-pill{display:none}
}
@media (max-width:1020px){
  .sidebar{transform:translateX(-102%);transition:transform .2s ease;box-shadow:var(--shadow)}
  .sidebar.open{transform:none}
  .sidebar-backdrop.show{display:block;position:fixed;inset:0;z-index:44;background:rgba(3,7,14,.55);backdrop-filter:blur(2px)}
  .shell{margin-left:0}
  .menu-btn{display:inline-grid}
  .grid-2,.grid-2.wide-left,.playground{grid-template-columns:1fr}
  .content{padding-top:20px}
}
@media (max-width:720px){
  .topbar{padding:9px 12px;gap:7px}
  .crumbs .crumb-label,.crumbs .crumb-sep{display:none}
  .crumbs strong{max-width:130px}
  .status-pill{padding:4px 8px}
  .kpi-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .kpi{padding:12px}
  .kpi-value{font-size:19px}
  .tool-controls,.form-grid,.adapter-form-grid,.form-grid-2,.form-grid-3{grid-template-columns:1fr}
  .env-row{grid-template-columns:1fr}
  .card{padding:15px}
  .kv th{width:128px}
  .search-trigger{display:none}
  .modal,.palette{padding-left:10px;padding-right:10px}
}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}
}

/* Start here / newbie guidance */
.newbie-help{margin:0 0 14px;padding:12px 14px;border-color:var(--line)}
.newbie-help summary{cursor:pointer;font-weight:650;color:var(--fg-2);font-size:13px}
.newbie-help[open] summary{margin-bottom:8px}
.newbie-help-body p{margin:0 0 6px;font-size:12.5px;line-height:1.5;color:var(--fg-2)}
.newbie-help-body ul{margin:0 0 8px 18px;padding:0;font-size:12.5px;line-height:1.6;color:var(--fg-2)}
.newbie-help-body li{margin:2px 0}
.start-status-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.start-status{padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel-2)}
.start-status b{display:block;font-size:13.5px;margin:3px 0;word-break:break-word}
.start-steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
.start-step{padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--panel-2);display:flex;flex-direction:column;gap:6px}
.start-step .step-num{width:24px;height:24px;border-radius:50%;background:var(--accent);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:12px}
.start-step h3{margin:2px 0 0;font-size:14px}
.start-step p{margin:0;font-size:12.5px;line-height:1.5;color:var(--muted)}
.start-step .btn-xs{align-self:flex-start;margin-top:auto}
.start-step-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:auto}
.start-step-actions .btn-xs{margin-top:0;align-self:auto}
.workflow-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px}
.workflow-card{padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--panel-2);display:flex;flex-direction:column;gap:6px}
.workflow-card h3{margin:0;font-size:14.5px}
.workflow-card .card-sub{margin:0;font-size:12.5px}
.workflow-prompt-label{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--muted);margin-top:4px}
.workflow-prompt{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel);font-size:11.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.workflow-tools{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-top:2px}
.start-tool-btn{font-size:10.5px}
.start-search{min-width:200px;padding:7px 9px;border:1px solid var(--line);border-radius:8px;background:var(--panel-2);color:var(--fg-2);font-size:12.5px}
.glossary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px}
.glossary-item{padding:10px 12px;border:1px solid var(--line);border-radius:9px;background:var(--panel-2);font-size:12.5px;line-height:1.5}
.glossary-item b{display:block;margin-bottom:2px;color:var(--fg-2)}
</style>
</head>
<body>
<a class="skip-link" href="#main">Skip to main content</a>
<div class="app">
  <aside class="sidebar" id="sidebar" aria-label="Primary navigation">
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18"/><path d="M7 8h10"/><path d="M5 15c1.8 3.2 4.2 5 7 5s5.2-1.8 7-5"/></svg>
      </div>
      <div class="brand-text">
        <div class="brand-name">Marina</div>
        <div class="brand-sub" id="ver">Multi Tool V1.0.0</div>
      </div>
    </div>
    <nav class="nav" aria-label="Sections">
      <div class="nav-group">Workspace</div>
      <a class="nav-link active" href="#sec-overview" data-nav="sec-overview">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>
        Overview
      </a>
      <a class="nav-link" href="#sec-advanced-stats" data-nav="sec-advanced-stats" id="advStatsNav">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/><circle cx="18" cy="7" r="3"/></svg>
        Advanced Stats
      </a>
      <a class="nav-link" href="#sec-memory" data-nav="sec-memory">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 5v2a3 3 0 0 0 3 3h2V4H9z"/><path d="M15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 0 5v2a3 3 0 0 1-3 3h-2V4h2z"/></svg>
        Memory
      </a>
      <a class="nav-link" href="#sec-workspace" data-nav="sec-workspace">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>
        Projects &amp; modes
      </a>
      <div class="nav-group">Runtime</div>
      <a class="nav-link" href="#sec-adapters" data-nav="sec-adapters">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/></svg>
        Adapters
      </a>
      <a class="nav-link" href="#sec-lsp" data-nav="sec-lsp">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 9l-4 3 4 3M16 9l4 3-4 3M13 5l-2 14"/></svg>
        LSP servers
      </a>
      <a class="nav-link" href="#sec-tools" data-nav="sec-tools">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4 2.5-2.5z"/></svg>
        Tools &amp; playground
      </a>
      <a class="nav-link" href="#sec-resources" data-nav="sec-resources">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z"/><path d="M14 3v5h5"/><path d="M8 13h8M8 17h5"/></svg>
        Resources &amp; prompts
      </a>
      <a class="nav-link" href="#sec-ecosystem" data-nav="sec-ecosystem">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/></svg>
        Ecosystem &amp; packs
      </a>
      <a class="nav-link" href="#sec-spec-kit" data-nav="sec-spec-kit">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z"/><path d="M14 3v6h6"/><path d="M9 14h6M9 17h4"/></svg>
        Spec Kit
      </a>
      <a class="nav-link" href="#sec-usage" data-nav="sec-usage">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>
        Usage &amp; executions
      </a>
      <div class="nav-group">Governance</div>
      <a class="nav-link" href="#sec-policy" data-nav="sec-policy">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>
        Policy
      </a>
      <a class="nav-link" href="#sec-secrets" data-nav="sec-secrets">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>
        Security &amp; env
      </a>
      <a class="nav-link" href="#sec-audit" data-nav="sec-audit">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="2"/></svg>
        Audit log
      </a>
      <div class="nav-group">App</div>
      <a class="nav-link" href="#sec-app-settings" data-nav="sec-app-settings" id="appSettingsNav">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M19.1 4.9l-2.2 2.2M7.1 16.9l-2.2 2.2"/></svg>
        App Settings
      </a>
      <a class="nav-link" href="#sec-app-commands" data-nav="sec-app-commands" id="appCommandsNav">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-6-6-6M12 19h8"/></svg>
        App Commands
      </a>
      <div class="nav-group">Help</div>
      <a class="nav-link" href="#sec-start" data-nav="sec-start">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-.8.8-1.8 1.2-1.8 2.8"/><circle cx="12" cy="17" r=".7" fill="currentColor"/></svg>
        Need Help!
      </a>
    </nav>
    <div class="sidebar-foot">
      <div class="local-badge"><span class="dot ok"></span> Local-only &middot; No telemetry</div>
      <div class="muted small">MIT licensed &middot; v<span id="verFoot">&mdash;</span></div>
    </div>
  </aside>
  <div class="sidebar-backdrop" id="sidebarBackdrop"></div>

  <div class="shell">
    <header class="topbar">
      <button class="icon-btn menu-btn" id="menuBtn" type="button" aria-label="Open navigation" title="Navigation">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      </button>
      <div class="crumbs">
        <span class="crumb-label">Project</span>
        <span class="crumb-sep">/</span>
        <strong id="topProject">Loading&hellip;</strong>
      </div>
      <div class="topbar-spacer"></div>
      <div class="topbar-actions">
        <button class="search-trigger" id="paletteBtn" type="button" title="Search sections and tools (Ctrl+K)">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <span>Search tools &amp; sections</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button class="icon-btn" id="helpBtn" type="button" title="Beginner help: coding with agents, workflows and glossary" aria-label="Open beginner help" style="font-weight:700">?</button>
        <span class="status-pill" id="statusPill" role="button" tabindex="0" title="Runtime health" aria-label="Runtime health - open System Health details">
          <span class="status-dot" id="healthDot"></span>
          <span id="healthText">Connecting&hellip;</span>
        </span>
        <span class="stats-pill" id="stats">calls 0 &middot; errors 0</span>
        <button class="icon-btn" id="themeBtn" type="button" title="Toggle light / dark theme" aria-label="Toggle theme"></button>
        <button class="btn-primary" id="refresh" type="button" title="Refresh all panels">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>
          Refresh
        </button>
      </div>
    </header>

    <main class="content" id="main">
      <!-- OVERVIEW -->
      <section class="section" id="sec-overview">
        <div class="page-head">
          <div>
            <div class="eyebrow">Overview</div>
            <h1>Runtime control center</h1>
            <p class="lead">Own-first MCP aggregation, tools, memory and governance &mdash; everything local, observable and policy-gated.</p>
          </div>
        </div>
        <span class="badge ok" id="runtimeBadge"><span class="dot ok"></span> Operational</span>


        <div class="grid-2 wide-left">
          <section class="card" id="currentConfigCard">
            <div class="card-head">
              <div>
                <h2>Current Configuration</h2>
                <p class="card-sub">Live runtime snapshot for the active workspace and Marina session.</p>
              </div>
              <span class="badge">live</span>
            </div>
            <h3 class="field-label" style="margin-top:0">Runtime metrics</h3>
        <div class="kpi-grid" aria-label="Runtime metrics">
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4 2.5-2.5z"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Tools</div><div class="kpi-value" id="kpiTools">&mdash;</div><div class="kpi-sub" id="kpiToolsSub">active catalog</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico ok" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Adapters ready</div><div class="kpi-value" id="kpiAdapters">&mdash;</div><div class="kpi-sub" id="kpiAdaptersSub">loading&hellip;</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h4M15 7h4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-4M8 12h8"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">External MCPs</div><div class="kpi-value" id="kpiExternal">&mdash;</div><div class="kpi-sub" id="kpiExternalSub">optional fallbacks</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 5v2a3 3 0 0 0 3 3h2V4H9z"/><path d="M15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 0 5v2a3 3 0 0 1-3 3h-2V4h2z"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Memory notes</div><div class="kpi-value" id="kpiMemory">&mdash;</div><div class="kpi-sub">persisted locally</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Tool calls</div><div class="kpi-value" id="kpiCalls">0</div><div class="kpi-sub" id="kpiCallsSub">0 errors</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico ok" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Uptime</div><div class="kpi-value" id="kpiUptime">0s</div><div class="kpi-sub">dashboard session</div></div>
          </div>
        </div>
            <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
            <div class="toolbar" role="group" aria-label="Configuration actions">
              <button class="btn-sm" id="advStatsBtn" type="button">Advanced Stats</button>
              <button class="btn-sm" id="guideBtn" type="button">View Configuration Guide</button>
              <button class="btn-sm" id="editGlobalBtn" type="button">Edit Global Config</button>
              <button class="btn-sm" id="changeProjBtn" type="button">Change Project</button>
              <button class="btn-sm danger" id="deleteProjBtn" type="button">Delete Project</button>
              <button class="btn-sm danger" id="shutdownBtn" type="button">Shutdown Server</button>
              <span class="inline-msg" id="cfgMsg" role="status"></span>
            </div>
            <div class="table-wrap kv-wrap">
              <table class="kv">
                <tbody>
                  <tr><th>Version</th><td id="cfgVersion">&hellip;</td></tr>
                  <tr><th>Active Project</th><td id="cfgProject">&hellip;</td></tr>
                  <tr><th>Interface</th><td id="cfgInterface">&hellip;</td></tr>
                  <tr><th>Backend</th><td id="cfgBackend">&hellip;</td></tr>
                  <tr><th>External MCPs</th><td><span id="cfgExternal" class="chips"></span><span class="muted ext-note" id="cfgExtNote"></span></td></tr>
                  <tr><th>Language Servers</th><td>
                    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px">
                      <span id="cfgLangs" class="chips"></span>
                      <span id="langCount" class="lang-count muted small"></span>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px">
                      <button id="langAdd" class="btn-sm" type="button" style="background:var(--accent);color:#fff;border-color:var(--accent)">+ Add language</button>
                      <button id="langSync" class="btn-sm" type="button" title="Auto-detect language servers from active project file types">Sync detected</button>
                      <label class="chip" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:6px 10px;margin:0">
                        <input type="checkbox" id="langAuto" checked style="margin:0">
                        <span>Auto sync</span>
                      </label>
                      <button id="langLspServersBtn" class="btn-sm" type="button" title="View/install LSP server binaries (opt-in; no global installs)">Open LSP servers</button>
                    </div>
                    <div id="langDetected" class="muted small" style="line-height:1.5;margin-bottom:4px"></div>
                    <div id="lspSummary" class="muted small" style="line-height:1.5"></div>
                  </td></tr>
                  <tr><th>Context</th><td id="cfgContext">&hellip;</td></tr>
                  <tr><th>Active Modes</th><td id="cfgModes">&hellip;</td></tr>
                  <tr><th>File Encoding</th><td id="cfgEncoding">&hellip;</td></tr>
                  <tr><th>Configuration File</th><td id="cfgFile">&hellip;</td></tr>
                  <tr><th>Global Config</th><td id="cfgGlobalFile">&hellip;</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <div class="stack">
            <section class="card" id="healthCard">
              <div class="card-head">
                <div>
                  <h2>System Health</h2>
                  <p class="card-sub">Live posture across adapters, policy and local storage.</p>
                </div>
                <span class="status-pill" id="healthPill"><span class="status-dot" id="healthDotCard"></span><span id="healthTextCard">Connecting&hellip;</span></span>
              </div>
              <div class="health-list">
                <div class="health-row">
                  <div class="health-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/></svg></div>
                  <div class="health-meta"><div class="health-label">Adapters</div><div class="health-val" id="healthAdapters">&hellip;</div></div>
                  <span class="badge" id="healthAdaptersBadge">&hellip;</span>
                </div>
                <div class="health-row">
                  <div class="health-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg></div>
                  <div class="health-meta"><div class="health-label">Backend</div><div class="health-val" id="healthBackend">&hellip;</div></div>
                  <span class="badge ok">own-first</span>
                </div>
                <div class="health-row">
                  <div class="health-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg></div>
                  <div class="health-meta"><div class="health-label">Policy</div><div class="health-val" id="healthPolicy">&hellip;</div></div>
                  <span class="badge" id="healthPolicyBadge">enforced</span>
                </div>
                <div class="health-row">
                  <div class="health-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 5v2a3 3 0 0 0 3 3h2V4H9z"/><path d="M15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 0 5v2a3 3 0 0 1-3 3h-2V4h2z"/></svg></div>
                  <div class="health-meta"><div class="health-label">Memory</div><div class="health-val" id="healthMemory">&hellip;</div></div>
                  <span class="badge" id="healthMemoryBadge">local</span>
                </div>
              </div>
              <div id="healthIssues" class="health-issues hidden" role="status" aria-live="polite">
                <div class="health-issues-head"><div><b>Attention needed</b> <span class="inline-msg" id="healthIssuesCount"></span></div><button type="button" class="btn-xs" id="healthOpenAdapters">Open Adapters</button></div>
                <div id="healthIssueList" class="health-issue-list"></div>
              </div>
              <div class="callout"><span aria-hidden="true">&#128274;</span><div><b>Private by design.</b> Secrets are redacted in tables, exports, logs and the raw config view (/api/secrets is value-free; only the Update dialog fetches a value to prefill it). No telemetry leaves this machine.</div></div>
            </section>
          </div>
        </div>
      </section>

      <!-- MEMORY -->
      <section class="section" id="sec-advanced-stats">
        <div class="page-head">
          <div><div class="eyebrow">Workspace</div><h1>Advanced Stats</h1><p class="lead">Tool calls and token usage across agents, with per-tool breakdowns and runtime details.</p></div>
        </div>
        <section class="card"><div id="advStatsBody"><p class="muted">Loading stats&hellip;</p></div></section>
      </section>
      <section class="section" id="sec-memory">
        <div class="page-head">
          <div><div class="eyebrow">Workspace</div><h1>Memory</h1><p class="lead">Persistent notes stored under <code>$MARINA_HOME</code> and exposed to agents as MCP resources.</p></div>
        </div>
        <section class="card" id="memoryCard">
          <div class="card-head">
            <div><h2>Memory</h2><p class="card-sub">Capture decisions, context and reusable notes. Click a row to view the full note.</p></div>
            <span class="badge" id="memCountBadge">&mdash;</span>
          </div>
          <div class="toolbar">
            <button class="btn-sm" id="addMemBtn" type="button">+ Add Memory</button>
            <select id="memSel" class="mem-select" title="Select a memory note"></select>
            <button class="btn-sm" id="memEditBtn" type="button">Edit Memory</button>
            <button id="delMemBtn" class="btn-sm danger" type="button">Delete Memory</button>
            <span class="inline-msg" id="memMsg" role="status"></span>
          </div>
          <div id="memForm" class="panel hidden">
            <div class="form-grid">
              <input id="memTitle" placeholder="Title (optional)" aria-label="Memory title">
              <input id="memTags" placeholder="Tags (comma separated)" aria-label="Memory tags">
              <input id="memProject" placeholder="Project name (optional — blank = all projects)" aria-label="Memory project">
            </div>
            <textarea id="memContent" placeholder="Memory content&hellip;" spellcheck="false" style="min-height:84px" aria-label="Memory content"></textarea>
            <div class="row" style="margin-top:10px">
              <button id="memSaveBtn" type="button">Save memory</button>
              <button id="memCancelBtn" class="btn-sm" type="button">Cancel</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Title</th><th>Tags</th><th>Updated</th><th>Preview</th></tr></thead>
              <tbody id="memTable"></tbody>
            </table>
          </div>
        </section>
        <section class="card" id="projectMemoryCard" style="margin-top:16px">
          <div class="card-head">
            <div><h2>Project memories</h2><p class="card-sub">Saved inside this project folder (<code>.marina/memory</code>). Agents read these at the start of work, so they remember past decisions in every new chat.</p></div>
            <span class="badge" id="pmCountBadge">&mdash;</span>
          </div>
          <div class="toolbar">
            <select id="pmSel" title="Select a project memory" style="min-width:180px;flex:1"></select>
            <button id="pmReadBtn" type="button">Read</button>
            <button class="btn-sm" id="pmEditBtn" type="button">Edit</button>
            <button id="pmDelBtn" class="btn-sm danger" type="button">Delete</button>
            <span class="inline-msg" id="pmMsg" role="status"></span>
          </div>
          <button class="btn-sm" id="pmAddBtn" type="button">+ Add project memory</button>
          <div id="pmForm" class="panel hidden" style="margin-top:10px">
            <input id="pmName" placeholder="Name (example: how-to-run-tests)" aria-label="Project memory name">
            <textarea id="pmContent" placeholder="Write what the agent should remember&hellip;" spellcheck="false" style="min-height:84px;margin-top:8px" aria-label="Project memory content"></textarea>
            <div class="row" style="margin-top:10px">
              <button id="pmSaveBtn" type="button">Save project memory</button>
              <button id="pmCancelBtn" class="btn-sm" type="button">Cancel</button>
            </div>
          </div>
          <div class="table-wrap" style="margin-top:12px">
            <table>
              <thead><tr><th>Title</th><th>Tags</th><th>Updated</th><th>Preview</th></tr></thead>
              <tbody id="pmTable"></tbody>
            </table>
          </div>
          <p class="muted" style="margin-top:10px;font-size:12.5px;line-height:1.5">Tip: in chat, ask your agent: &ldquo;Save this in project memory&rdquo;. Next time, the agent reads it again. These files stay inside the project folder.</p>
        </section>
      </section>

      <!-- WORKSPACE / PROJECTS & MODES -->
      <section class="section" id="sec-workspace">
        <div class="page-head">
          <div><div class="eyebrow">Workspace</div><h1>Projects &amp; modes</h1><p class="lead">Switch workspaces safely, then tune the active mode and context preset.</p></div>
        </div>
        <div class="stack">
          <section class="card">
            <div class="card-head"><div><h2>Registered projects</h2><p class="card-sub">Marina can switch between folders without losing registry state.</p></div></div>
            <div class="toolbar">
              <input id="projPath" placeholder="Project folder path&hellip;" style="flex:1;min-width:220px">
              <button id="projAdd" type="button">Add project</button>
              <span class="inline-msg" id="projMsg" role="status"></span>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Path</th><th>Last used</th><th>Active</th><th></th></tr></thead>
                <tbody id="projTable"></tbody>
              </table>
            </div>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Modes &amp; contexts</h2><p class="card-sub">Multiple active modes combine safely (any deny or confirmation rule wins). Use <b>Add mode</b> for multi-mode or <b>Replace</b> for a single mode; context tunes agent behavior.</p></div></div>
            <div class="chips" id="modeChips" aria-label="Active modes"></div>
            <div class="toolbar">
              <b>Mode</b>
              <select id="modeSel" style="min-width:220px;flex:1"></select>
              <button id="modeAdd" type="button">Add mode</button>
              <button id="modeUse" type="button" class="btn-sm">Replace</button>
            </div>
            <div class="muted" id="modeDesc" style="min-height:36px;font-size:12.5px;line-height:1.5"></div>
            <div class="toolbar ctx-toolbar" style="margin-top:16px">
              <b>Context</b>
              <select id="ctxSel"></select>
              <button id="ctxUse" type="button">Use context</button>
              <button id="ctxExport" type="button">Export config</button>
            </div>
            <div class="muted" id="ctxDesc" style="min-height:36px;font-size:12.5px;line-height:1.5"></div>
          </section>
        </div>
      </section>

      <!-- ADAPTERS -->
      <section class="section" id="sec-adapters">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>Adapters</h1><p class="lead">Own adapters ship built-in and initialize in parallel; external MCPs are optional fallbacks.</p></div>
        </div>
        <section class="card">
          <div class="card-head">
            <div><h2>Adapters</h2><p class="card-sub">Toggle, inspect or edit adapter configuration. Ready adapters contribute tools to the catalog.</p></div>
            <div class="row">
              <span class="badge" id="adapterSummary">&mdash;</span>
              <button id="adapterAddBtn" class="btn-sm" type="button" title="Add or configure an adapter from installed manifests">+ Add adapter</button>
            </div>
          </div>
          <div class="toolbar">
            <div class="search-field">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input id="adapterFilter" placeholder="Filter adapters&hellip;" autocomplete="off">
            </div>
            <button type="button" class="btn-xs" id="adapterHelpBtn" title="How to add adapters">&#9432; How to add adapters</button>
            <span class="inline-msg" id="adapterMsg" role="status"></span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Id</th><th>Status</th><th>Kind</th><th>Tools</th><th>Risk</th><th>Distribution</th><th>Error</th><th>Action</th></tr></thead>
              <tbody id="adapters"></tbody>
            </table>
          </div>
        </section>
      </section>

      <!-- LSP SERVERS -->
      <section class="section" id="sec-lsp">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>LSP servers</h1><p class="lead">Detect installed language servers, sync project languages and opt-in install servers into Marina's managed folder. No admin/global installs; servers start lazily on query, preview refactors by default, and only edit files when explicitly asked with apply:true.</p></div>
        </div>
        <section class="card">
          <div class="card-head">
            <div><h2>Language server management</h2><p class="card-sub">PATH + managed installs under <code>$MARINA_HOME/lsp-servers</code> are auto-detected (npm/go/rustup/pip/gem/cargo/dotnet/composer + official release assets). Install runs only when you click. Every server has an info icon with setup details, installation commands, default settings and initializationOptions.</p></div>
            <span class="badge" id="lspPageSummary">&mdash;</span>
          </div>
          <div class="toolbar">
            <button id="lspPageRefresh" class="btn-xs" type="button">Refresh</button>
            <button id="lspPageSync" class="btn-xs" type="button" title="Detect project languages and matching LSP servers; enables the lsp adapter">Automatically Sync (LSP)</button>
            <button id="lspPageInstallMissing" class="btn-xs" type="button" title="Install all missing auto-installable servers into $MARINA_HOME/lsp-servers">Install missing (auto)</button>
            <button id="lspPageSmoke" class="btn-xs" type="button" title="Per-recipe catalog smoke matrix: language mapping, settings/initOptions, guides, installer availability (no servers started)">Smoke matrix</button>
            <button id="lspPageSmokeLive" class="btn-xs" type="button" title="Smoke matrix + lazily initialize every available LSP server (reports startup timing/errors)">Smoke (live)</button>
            <button id="lspPageGuide" class="btn-xs" type="button" title="Read the LSP guide resource">LSP guide</button>
            <span class="inline-msg" id="lspPageMsg" role="status"></span>
          </div>
          <div class="muted small" id="lspPagePaths" style="margin-bottom:8px"></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Server</th><th>Languages</th><th>Status</th><th>Binary / install source</th><th>Action</th></tr></thead>
              <tbody id="lspPageList"><tr><td colspan="5" class="muted">Loading LSP catalog&hellip;</td></tr></tbody>
            </table>
          </div>
          <div class="callout" style="margin-top:12px"><span aria-hidden="true">&#9881;</span><div><b>Fresh machine?</b> Click <b>Install missing (auto)</b> or Install on a row. Optional CLI: <code>marina lsp status</code> / <code>marina lsp install --all</code>. Manual servers: Dart/Flutter SDK, terraform-ls, clangd, Kotlin, Swift (install on PATH and Refresh). Available queries: <code>lsp_status</code>, <code>lsp_diagnostics</code>, <code>lsp_definition</code>, <code>lsp_references</code>, <code>lsp_implementation</code>, <code>lsp_hover</code>, <code>lsp_document_symbols</code>, <code>lsp_workspace_symbols</code>, <code>lsp_completion</code>, <code>lsp_signature_help</code>, <code>lsp_code_actions</code>, <code>lsp_rename_preview</code>, <code>lsp_format_preview</code>.</div></div>
        </section>
      </section>

      <!-- TOOLS -->
      <section class="section" id="sec-tools">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>Tools &amp; playground</h1><p class="lead">Explore the aggregated catalog, compose JSON arguments and execute tools with full policy checks.</p></div>
        </div>
        <section class="card">
          <div class="card-head">
            <div><h2>Tool catalog &amp; playground</h2><p class="card-sub">Select a tool, generate starter arguments, then call it against the active project.</p></div>
            <span class="badge" id="toolCountPill">&mdash;</span>
          </div>
          <div class="playground">
            <div class="playground-form">
              <div class="tool-controls">
                <input id="toolFilter" placeholder="Filter tools&hellip;" autocomplete="off" aria-label="Filter tools">
                <select id="toolSel" aria-label="Tool"></select>
              </div>
              <div class="tool-desc" id="toolHint">Select a tool to see its description.</div>
              <label class="field-label" for="argsBox">Arguments (JSON)</label>
              <textarea id="argsBox" class="args-box" spellcheck="false">{}</textarea>
              <div class="playground-actions">
                <button id="callBtn" type="button">Call tool</button>
                <button id="exampleBtn" class="btn-sm" type="button">Example args</button>
                <button id="confirmBtn" class="btn-sm hidden" type="button">Confirm &amp; retry</button>
                <span class="muted small">Ctrl / &#8984; + Enter to call</span>
              </div>
            </div>
            <div class="playground-out">
              <div class="out-head">
                <span class="out-title">Result</span>
                <button id="copyOutBtn" class="btn-xs" type="button">Copy output</button>
              </div>
              <pre id="callOut">(result will appear here)</pre>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <div><h2>Available tools (enable / disable)</h2><p class="card-sub">Fine-grained per-tool controls persisted to the active Marina config.</p></div>
          </div>
          <div class="toolbar">
            <div class="search-field">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input id="tglFilter" placeholder="Filter tools by name or description&hellip;" autocomplete="off">
            </div>
            <select id="tglScope" aria-label="Filter tools by adapter or ownership"><option value="">all adapters</option></select>
            <button type="button" class="btn-xs" id="tglAuditBtn" title="Audit tool names, descriptions, schemas and duplicate replicas">Catalog audit</button>
            <span class="inline-msg" id="tglCount"></span>
          </div>
          <div id="tglList" class="tool-list"></div>
          <div class="res-pager" id="tglPager"></div>
        </section>
      </section>

      <!-- RESOURCES & PROMPTS -->
      <section class="section" id="sec-resources">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>Resources &amp; prompts</h1><p class="lead">Inspect MCP resources and render prompt templates exactly as clients receive them.</p></div>
        </div>
        <div class="grid-2">
          <section class="card">
            <div class="card-head"><div><h2>Resources</h2><p class="card-sub">Read-only MCP resources exposed by active adapters. Own-first: external MCP resources are hidden by default and descriptions are trimmed for efficient listing.</p></div><span class="badge" id="resCount"></span></div>
            <div class="res-toolbar">
              <div class="search-field">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
                <input id="resSearch" placeholder="Filter resources&hellip;" autocomplete="off" aria-label="Filter resources">
              </div>
              <select id="resAdapterFilter" aria-label="Filter resources by adapter"><option value="">all adapters</option></select>
              <label title="Include resources exposed by external MCP adapters"><input type="checkbox" id="resShowExternal"> Show external</label>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>URI</th><th>Name</th><th>Type</th><th></th></tr></thead>
                <tbody id="resTable"></tbody>
              </table>
            </div>
            <div class="res-pager" id="resPager"></div>
            <pre id="resOut" class="hidden"></pre>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Prompts</h2><p class="card-sub">Reusable prompts exposed over MCP by own adapters (own-first; bundled prompt templates live in <code>resources/prompts</code>).</p></div><span class="badge" id="prCount"></span></div>
            <div class="res-toolbar">
              <div class="search-field">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
                <input id="prSearch" placeholder="Filter prompts&hellip;" autocomplete="off" aria-label="Filter prompts">
              </div>
              <select id="prAdapterFilter" aria-label="Filter prompts by adapter"><option value="">all adapters</option></select>
              <span class="muted small" id="prFilterCount"></span>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Description</th><th></th></tr></thead>
                <tbody id="prTable"></tbody>
              </table>
            </div>
            <pre id="prOut" class="hidden"></pre>
          </section>
        </div>
      </section>

      <!-- USAGE & EXECUTIONS -->
      <section class="section" id="sec-usage">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>Usage &amp; executions</h1><p class="lead">Tool call distribution, execution queue state and the most recent tool run.</p></div>
        </div>
        <div class="grid-2 wide-left">
          <section class="card" id="toolUsageCard">
            <div class="card-head"><div><h2>Tool Usage</h2><p class="card-sub">Aggregated from the local audit trail. Errors = actual execution failures; policy confirmations/denials excluded. Hover an error count for the last failure reason.</p></div></div>
            <div id="toolUsage"><div class="empty-state"><span class="empty-title">No tool calls yet.</span><span>Call a tool from the playground to see usage here.</span></div></div>
          </section>
          <div class="stack">
            <section class="card" id="execQueueCard">
              <div class="card-head"><div><h2>Executions Queue</h2><p class="card-sub">Queued and running executions.</p></div></div>
              <div id="execQueue"><div class="empty-state"><span class="empty-title">No executions queued.</span><span>Background work will appear here.</span></div></div>
            </section>
            <section class="card" id="lastExecCard">
              <div class="card-head"><div><h2>Last Execution</h2><p class="card-sub">Most recent execution outcome.</p></div></div>
              <div id="lastExec"><div class="empty-state"><span class="empty-title">No executions yet.</span><span>Run a tool to record the first execution.</span></div></div>
            </section>
          </div>
        </div>
      </section>

      <!-- POLICY -->
      <section class="section" id="sec-policy">
        <div class="page-head">
          <div><div class="eyebrow">Governance</div><h1>Policy</h1><p class="lead">Declarative allow/deny rules with per-tool confirmation, argument blocking, output caps and timeouts.</p></div>
        </div>
        <section class="card">
          <div class="card-head">
            <div><h2>Policy (JSON) &mdash; persisted to marina.config.json</h2><p class="card-sub">Example shape below. Invalid JSON is rejected before saving.</p></div>
          </div>
          <div class="muted mono small" style="margin-bottom:8px;line-height:1.6">{"default":"allow|deny","perTool":{"adapter__tool":{"allow":false,"requireConfirm":true,"argsDeny":["rm -rf"],"maxOutputChars":60000,"timeoutMs":60000}}}</div>
          <textarea id="policyBox" spellcheck="false" style="min-height:180px" aria-label="Policy JSON"></textarea>
          <div class="row" style="margin-top:10px">
            <button id="savePolicy" type="button">Save policy</button>
            <span id="policyMsg" class="inline-msg" role="status"></span>
          </div>
        </section>
      </section>

      <!-- SECURITY & ENV -->
      <section class="section" id="sec-secrets">
        <div class="page-head">
          <div><div class="eyebrow">Governance</div><h1>Security &amp; environment</h1><p class="lead">Environment requirements, secret file references and the redacted effective configuration.</p></div>
        </div>
        <div class="grid-2 wide-left">
          <section class="card">
            <div class="card-head"><div><h2>Configuration</h2><p class="card-sub">Secret file paths and the redacted effective config.</p></div></div>
            <label class="field-label" for="secretFilesBox">Secret env files (one path per line; values never shown)</label>
            <textarea id="secretFilesBox" spellcheck="false" style="min-height:74px"></textarea>
            <div class="row" style="margin-top:10px;margin-bottom:14px">
              <button id="saveSecrets" type="button">Save secret files</button>
              <button id="dlConfig" class="btn-sm" type="button">Download config</button>
              <span id="secretsMsg" class="inline-msg" role="status"></span>
            </div>
            <div class="out-head">
              <span class="out-title">Effective config (redacted)</span>
              <button id="copyConfigBtn" class="btn-xs" type="button">Copy JSON</button>
            </div>
            <pre id="configView">(loading&hellip;)</pre>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Environment requirements</h2><p class="card-sub">Variables required by <b>enabled</b> adapters (disabled adapters are hidden until re-enabled), ordered <b>no env required</b> first, then <b>set</b>, then <b>connected</b>, then <b>not set</b>. Values stay masked in tables, exports and logs (/api/secrets is value-free; the Update dialog fetches the value itself to prefill); use <b>Set value</b> / <b>Update</b> (with Show toggle) to view or edit.</p></div><span class="badge" id="envSummary"></span></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Adapter</th><th>Env var</th><th>Status</th><th>Action</th></tr></thead>
                <tbody id="envTable"></tbody>
              </table>
            </div>
            <div class="callout"><span aria-hidden="true">&#128273;</span><div><b>How to set:</b> click <b>Set value</b> on a row (saved locally to that adapter's <code>envVars</code> in <code>marina.config.json</code> and applied on adapter restart), or add <code>NAME=value</code> lines to a secret file listed under <b>Configuration</b> and click <b>Save secret files</b>. Click the <b>i</b> info icon next to a variable to see its expected format and example. For a <b>set</b> row, click <b>Update</b> to load the existing value masked into the editor (Show/Hide) or <b>Clear</b> to remove the adapter override.</div></div>
          </section>
        </div>
      </section>

      <!-- ECOSYSTEM -->
      <section class="section" id="sec-ecosystem">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>Ecosystem &amp; packs</h1><p class="lead">Adapter catalog, installed skill and prompt packs, and trusted publisher keys &mdash; read-only view of the local ecosystem.</p></div>
          <div class="row"><span class="badge" id="ecoSummaryBadge">&mdash;</span><button class="btn-sm" id="ecoRemoteSyncBtn" type="button" title="Fetch the configured remote adapter and pack catalogs now">Sync remote</button><button class="btn-sm" id="ecoUpgradeAllBtn" type="button" disabled title="No updates available">Upgrade all</button><span class="muted small" id="ecoRemoteHint"></span><button class="btn-sm" id="ecoDoctorBtn" type="button">Run doctor</button><button class="btn-sm" id="ecoRefresh" type="button">Refresh ecosystem</button></div>
        </div>
        <div class="kpi-grid" aria-label="Ecosystem metrics">
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Catalog manifests</div><div class="kpi-value" id="ecoKpiCatalog">&mdash;</div><div class="kpi-sub" id="ecoKpiCatalogSub">loading&hellip;</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico ok" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Signed / trusted</div><div class="kpi-value" id="ecoKpiSigned">&mdash;</div><div class="kpi-sub">publisher signatures</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5z"/><path d="M14 3v5h5"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Installed packs</div><div class="kpi-value" id="ecoKpiPacks">&mdash;</div><div class="kpi-sub" id="ecoKpiPacksSub">skills &amp; prompts</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico ok" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3M17 6l3 3"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Trusted keys</div><div class="kpi-value" id="ecoKpiKeys">&mdash;</div><div class="kpi-sub">local Ed25519 trust store</div></div>
          </div>
        </div>
        <section class="card" style="margin-top:16px">
          <div class="card-head">
            <div><h2>Adapter catalog</h2><p class="card-sub">Built-in and local manifests with validation and publisher signature status. Built-in <b>own</b> adapters are signed with the <b>Marina Team</b> release key (trusted as a built-in anchor) and show <b>trusted (own)</b>; verified third-party manifests show unsigned unless their publisher signs them. Local/community manifests, remote catalogs, packs and bundles verify against the same trust store.</p></div>
            <div class="row"><span class="badge" id="ecoCatalogBadge">&mdash;</span><span class="badge warn hidden" id="ecoOutdatedBadge">&mdash;</span><button class="btn-xs" id="ecoValidateBtn" type="button">Validate all</button></div>
          </div>
          <div class="toolbar">
            <div class="search-field">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input id="ecoCatalogSearch" placeholder="Filter catalog by id, name, type or tag&hellip;" autocomplete="off" aria-label="Filter catalog">
            </div>
            <select id="ecoSigFilter" aria-label="Filter catalog by signature">
              <option value="">all signatures</option>
              <option value="unsigned">unsigned</option>
              <option value="trusted">trusted</option>
              <option value="untrusted">untrusted</option>
              <option value="invalid">invalid</option>
            </select>
            <select id="ecoTierFilter" aria-label="Filter catalog by tier">
              <option value="">all tiers</option>
              <option value="own">own</option>
              <option value="verified">verified</option>
              <option value="community">community</option>
              <option value="local">local</option>
            </select>
            <span class="inline-msg" id="ecoCatalogCount"></span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Name</th><th>Type</th><th>Tier</th><th>Risk</th><th>Signature</th><th>State</th><th></th></tr></thead>
              <tbody id="ecoCatalogTable"><tr><td colspan="8" class="muted">Loading catalog&hellip;</td></tr></tbody>
            </table>
          </div>
        </section>
        <div class="grid-2" style="margin-top:16px">
          <section class="card">
            <div class="card-head"><div><h2>Installed packs</h2><p class="card-sub">Skill and prompt resource packs installed under <code>$MARINA_HOME/packs</code>.</p></div><div class="row"><span class="badge warn hidden" id="ecoPacksOutdatedBadge">&mdash;</span><span class="badge" id="ecoPacksBadge">&mdash;</span></div></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Version</th><th>Signature</th><th>Items</th><th>Installed</th><th></th></tr></thead>
                <tbody id="ecoPacksTable"><tr><td colspan="6" class="muted">Loading packs&hellip;</td></tr></tbody>
              </table>
            </div>
            <h3 class="field-label">Remote pack catalog (cached)</h3>
            <div class="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Version</th><th>Author</th><th></th></tr></thead>
                <tbody id="ecoRemotePacksTable"><tr><td colspan="4" class="muted">Loading remote packs&hellip;</td></tr></tbody>
              </table>
            </div>
            <p class="muted small" id="ecoRemotePacksNote">Cache only &mdash; sync with <code>marina pack sync --allow-remote</code>, then install explicitly.</p>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Trusted publisher keys</h2><p class="card-sub">Ed25519 public keys trusted for manifests, remote catalogs, packs and bundles. Trusting a key lets its signed artifacts verify as trusted.</p></div><span class="badge" id="ecoKeysBadge">&mdash;</span></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Key ID</th><th>Name</th><th>Added</th><th></th></tr></thead>
                <tbody id="ecoKeysTable"><tr><td colspan="4" class="muted">Loading trusted keys&hellip;</td></tr></tbody>
              </table>
            </div>
            <label class="field-label" for="ecoKeyName">Publisher name (optional)</label>
            <input id="ecoKeyName" placeholder="Marina Team" autocomplete="off" aria-label="Publisher name">
            <label class="field-label" for="ecoKeyPem">Public key PEM</label>
            <textarea id="ecoKeyPem" placeholder="-----BEGIN PUBLIC KEY-----" spellcheck="false" aria-label="Public key PEM"></textarea>
            <div class="row" style="margin-top:8px">
              <button class="btn-sm" id="ecoKeyAdd" type="button">Trust this key</button>
              <span class="inline-msg" id="ecoKeyMsg" role="status"></span>
            </div>
          </section>
        </div>
        <section class="card" style="margin-top:16px">
          <div class="card-head"><div><h2>Profile bundles</h2><p class="card-sub">Paste a <code>marina.bundle/v1</code> JSON to inspect its hash and signature status, or preview an import against the current config. Preview is dry-run &mdash; nothing is written. Apply imports with <code>marina bundle import</code>.</p></div><span class="badge" id="ecoBundleBadge">dry-run only</span></div>
          <label class="field-label" for="ecoBundleJson">Bundle JSON</label>
          <textarea id="ecoBundleJson" placeholder='{"schema":"marina.bundle/v1",...}' spellcheck="false" aria-label="Bundle JSON"></textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn-sm" id="ecoBundleInspectBtn" type="button">Inspect bundle</button>
            <button class="btn-sm" id="ecoBundlePreviewBtn" type="button">Preview import</button>
            <label class="chip" style="cursor:pointer"><input type="checkbox" id="ecoBundleRequireSig"> require trusted signature</label>
            <span class="inline-msg" id="ecoBundleMsg" role="status"></span>
          </div>
          <pre id="ecoBundleOut" class="hidden"></pre>
        </section>
      </section>

      <!-- SPEC KIT -->
      <section class="section" id="sec-spec-kit">
        <div class="page-head">
          <div><div class="eyebrow">Runtime</div><h1>Spec Kit — Plan your work simply</h1><p class="lead">Describe what you want to build. Spec Kit writes simple planning files (<code>.specify/</code>) and a to-do list you follow step by step. No code changes happen until you build the tasks yourself.</p></div>
          <div class="row"><label class="muted small" for="skProjectSel">Project</label><select id="skProjectSel" aria-label="Spec Kit project" title="Spec Kit reads and writes only the selected project" style="min-width:240px;max-width:380px"></select><span class="badge" id="skInitBadge">&mdash;</span><button class="btn-sm" id="skViewConstitution" type="button" disabled>Constitution</button><button class="btn-sm" id="skViewBugfix" type="button" disabled>Active bugfix</button><button class="btn-sm" id="skViewAssessment" type="button" disabled>Active assessment</button><button class="btn-sm" id="skRefresh" type="button">Refresh Spec Kit</button><button class="btn-sm" id="skOpenTool" type="button" title="Open spec_kit_status in the tools playground">Open status tool</button></div>
        </div>
        <section class="card" id="skGuideCard">
          <div class="card-head"><div><h2 id="skGuideTitle">How it works</h2><p class="card-sub" id="skGuideText">Spec Kit helps you plan before you build: 1) describe it, 2) make a plan, 3) follow the to-do list.</p><p class="muted small" style="margin-top:6px">Working folder: <code id="skTargetDir">loading…</code> — Spec Kit reads and writes planning files only in the project selected above. Pick another project in the dropdown to switch live so features, bugfix dossiers, idea assessments and the to-do list reflect that project. If you switch project elsewhere, this page follows the new active project.</p></div><span class="badge" id="skGuideBadge">step by step</span></div>
          <div class="chips" id="skGuideSteps">
            <span class="chip" id="skStep1"><span class="chip-dot"></span>1. Set up &amp; describe</span>
            <span class="chip" id="skStep2"><span class="chip-dot"></span>2. Plan &amp; to-do list</span>
            <span class="chip" id="skStep3"><span class="chip-dot"></span>3. Build &amp; tick off</span>
            <button class="btn-sm hidden" id="skSetupBtn" type="button">Set up Spec Kit</button>
          </div>
          <p class="muted small" style="margin-top:8px">You can ignore the tool names below &mdash; the buttons do the work. Words like &ldquo;spec&rdquo; just mean a short written description of your feature; &ldquo;plan&rdquo; is how you will build it; &ldquo;tasks&rdquo; are small steps.</p>
        </section>
        <div class="kpi-grid" aria-label="Spec Kit metrics">
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z"/><path d="M14 3v6h6"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">You are working on</div><div class="kpi-value" id="skKpiActive" style="font-size:16px">&mdash;</div><div class="kpi-sub" id="skKpiActiveSub">no active feature</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico ok" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Features started</div><div class="kpi-value" id="skKpiFeatures">&mdash;</div><div class="kpi-sub">specs in workspace</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Steps done</div><div class="kpi-value" id="skKpiTasks">&mdash;</div><div class="kpi-sub" id="skKpiTasksSub">across features</div></div>
          </div>
          <div class="kpi">
            <div class="kpi-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></div>
            <div class="kpi-body"><div class="kpi-label">Bugs / ideas saved</div><div class="kpi-value" id="skKpiOther">&mdash;</div><div class="kpi-sub" id="skKpiOtherSub">dossiers in workspace</div></div>
          </div>
        </div>
        <section class="card" style="margin-top:16px" id="skFeaturesCard">
          <div class="card-head">
            <div><h2>Your features</h2><p class="card-sub">Each feature is a small written plan (called a &ldquo;spec&rdquo;). Constitution (your rules): <b id="skConstitution">&mdash;</b> &middot; Folder: <code id="skSpecDir">&mdash;</code></p></div>
            <div class="row"><span class="inline-msg" id="skAnalyzeMsg" role="status"></span><span class="badge" id="skFeaturesBadge">&mdash;</span></div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Feature</th><th>Spec</th><th>Plan</th><th>Tasks</th><th>Clarifications</th><th>Checklists</th><th></th></tr></thead>
              <tbody id="skFeaturesTable"><tr><td colspan="7" class="muted">Loading Spec Kit status&hellip;</td></tr></tbody>
            </table>
          </div>
        </section>
        <div class="grid-2" style="margin-top:16px">
          <section class="card" id="skStartCard">
            <div class="card-head"><div><h2>Start something new</h2><p class="card-sub">Create a feature plan, bugfix dossier or idea assessment in this project.</p></div></div>
            <div class="row" style="margin-bottom:6px">
              <select id="skQuickKind" aria-label="Spec Kit item type">
                <option value="feature">New feature (build something)</option>
                <option value="bugfix">Report a bug</option>
                <option value="assessment">Check an idea</option>
              </select>
              <input id="skQuickTitle" placeholder="Title or idea&hellip;" aria-label="Title or idea" style="flex:1;min-width:180px" autocomplete="off">
              <button class="btn-sm" id="skQuickCreate" type="button">Create</button>
            </div>
            <span class="inline-msg" id="skQuickMsg" role="status"></span>
            <p class="muted small">Creates the spec, bugfix dossier or assessment under <code>.specify/</code> using the matching <code>spec_kit_*</code> tool and makes it active.</p>
            <h3 class="field-label" style="margin-top:14px">Suggested next step (easy buttons)</h3>
            <div class="chips" id="skNextActions"><span class="muted small">Loading&hellip;</span></div>
            <p class="muted small" style="margin-top:10px">Tip: you do not need tool names. Use <b>Start something new</b>, then follow the buttons in your feature row (Write plan &rarr; Make task list &rarr; Check quality), and tick steps off in the to-do list.</p>
          </section>
          <section class="card" id="skTodoCard">
            <div class="card-head"><div><h2>Your to-do list (steps for the current feature)</h2><p class="card-sub">Task steps from the current feature&rsquo;s <code>tasks.md</code>.</p></div></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Task</th><th>Status</th><th>Phase</th><th></th></tr></thead>
                <tbody id="skTasksTable"><tr><td colspan="5" class="muted">Loading tasks&hellip;</td></tr></tbody>
              </table>
            </div>
            <div class="row" style="margin-top:8px">
              <button class="btn-sm" id="skImplementBtn" type="button" title="Show the next pending task packet with spec/plan context">Next task packet</button>
              <span class="inline-msg" id="skTaskMsg" role="status"></span>
            </div>
          </section>
        </div>
        <div class="grid-2" style="margin-top:16px">
          <section class="card">
            <div class="card-head"><div><h2>Bugfix dossiers</h2><p class="card-sub">Bug-fix records under <code>.specify/bugfixes</code>. Use the status menu to update, <b>Work on this</b> to make one active, or <b>Delete</b> to remove it.</p></div><span class="badge" id="skBugfixBadge">&mdash;</span></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Title</th><th>Status</th><th></th></tr></thead>
                <tbody id="skBugfixesTable"><tr><td colspan="4" class="muted">Loading bugfixes&hellip;</td></tr></tbody>
              </table>
            </div>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Idea assessments</h2><p class="card-sub">Assessment records under <code>.specify/assessments</code>. Use the decision menu to update go/clarify/stop, <b>Work on this</b> to make one active, or <b>Delete</b> to remove it.</p></div><span class="badge" id="skAssessBadge">&mdash;</span></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Idea</th><th>Decision</th><th></th></tr></thead>
                <tbody id="skAssessmentsTable"><tr><td colspan="4" class="muted">Loading assessments&hellip;</td></tr></tbody>
              </table>
            </div>
          </section>
        </div>
      </section>

      <!-- AUDIT -->
      <section class="section" id="sec-audit">
        <div class="page-head">
          <div><div class="eyebrow">Governance</div><h1>Audit log</h1><p class="lead">Recent tool calls with adapter, status, duration and redacted arguments.</p></div>
        </div>
        <section class="card">
          <div class="card-head">
            <div><h2>Recent audit</h2><p class="card-sub">Inspect and export local execution evidence. <b>Unknown tool</b> = a caller asked for a tool that is not available in the active project. <b>Error</b> = the tool ran and failed (reason shown with the entry). Confirmation/policy entries are normal safety stops, not failures.</p></div>
          </div>
          <div class="toolbar">
            <div class="search-field">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input id="auditFilter" placeholder="Filter audit&hellip;" autocomplete="off">
            </div>
            <select id="auditStatus" aria-label="Audit status filter">
              <option value="">all status</option>
              <option value="ok">ok</option>
              <option value="error">Error</option>
              <option value="unknown_tool">Unknown tool</option>
              <option value="confirm_required">Confirmation needed</option>
              <option value="denied_by_policy">Denied by policy</option>
              <option value="disabled_by_mode">Disabled by mode</option>
              <option value="disabled_by_config">Disabled by config</option>
            </select>
            <a id="auditExport" class="btn btn-sm" href="/api/audit/export">Export JSONL</a>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Time</th><th>Adapter</th><th>Tool</th><th>Status</th><th>ms</th><th>Args (redacted)</th></tr></thead>
              <tbody id="audit"></tbody>
            </table>
          </div>
        </section>
      </section>
      <!-- APP SETTINGS -->
      <section class="section" id="sec-app-settings">
        <div class="page-head">
          <div><div class="eyebrow">App</div><h1>App Settings</h1><p class="lead">Enterprise-level settings for the Marina app itself: dashboard server, audit, session defaults, storage and danger zone. Domain editors (Policy, Security, Adapters, Tools) stay in their own sections.</p></div>
        </div>
        <section class="card">
          <div class="card-head"><div><h2>Dashboard Server</h2><p class="card-sub">Saved to the active project config (or global config). Host/port apply after restart; menu highlight applies immediately.</p></div><span class="inline-msg" id="appSettingsMsg" role="status"></span></div>
          <label class="field-label">Dashboard server — host (IP or name)</label>
          <div class="form-grid">
            <input id="appHost" placeholder="127.0.0.1" aria-label="Dashboard host">
            <input id="appPort" type="number" min="1" max="65535" placeholder="Port (4310)" aria-label="Dashboard port">
          </div>
          <div class="row" style="margin-top:8px">
            <label class="chip" style="cursor:pointer"><input type="checkbox" id="appAutoOpen"> Auto-open dashboard when an agent session starts</label>
            <label class="chip" style="cursor:pointer"><input type="checkbox" id="appPopup"> Allow browser popup</label>
          </div>
          <p class="muted" style="font-size:12.5px;line-height:1.5;margin-top:8px">Access token: <b id="appTokenStatus">—</b>. Non-loopback hosts require a token (fail-closed). Set it with the <code>MARINA_DASHBOARD_TOKEN</code> environment variable, then restart — the token value is never shown here.</p>
          <div class="row" style="margin-top:14px">
            <button id="appSettingsSave" type="button">Save Dashboard Settings</button>
          </div>
        </section>
        <section class="card" style="margin-top:16px">
          <div class="card-head"><div><h2>Menu Highlight</h2><p class="card-sub">How the left menu selection behaves. Applies immediately — no Save needed.</p></div></div>
          <label class="field-label">Menu highlight (applies immediately)</label>
          <select id="appNavHighlightSel"><option value="scroll">Follow scroll position — highlight changes while scrolling</option><option value="click">Lock to clicked item — highlight stays on what you clicked, and only that section opens</option></select>
          <p class="muted" style="font-size:12.5px;line-height:1.5;margin-top:8px">Changing this dropdown applies instantly and is saved automatically. In Lock mode, clicking a menu item also opens only that section on the right side.</p>
        </section>
        <section class="card" style="margin-top:16px">
          <div class="card-head"><div><h2>Audit</h2><p class="card-sub">Local execution evidence switches. Applies immediately.</p></div><span class="inline-msg" id="appAuditMsg" role="status"></span></div>
          <label class="field-label">Audit log</label>
          <div class="row">
            <label class="chip" style="cursor:pointer"><input type="checkbox" id="appAuditEnabled"> Record audit events</label>
            <input id="appAuditMax" type="number" min="0" max="5000" style="max-width:190px" placeholder="Max preview chars">
          </div>
          <div class="row" style="margin-top:14px">
            <button id="appAuditSave" type="button">Save Audit Settings</button>
          </div>
        </section>
        <section class="card" style="margin-top:16px">
          <div class="card-head"><div><h2>Session Defaults</h2><p class="card-sub">Defaults for agent sessions. Applies immediately.</p></div><span class="inline-msg" id="appDefaultsMsg" role="status"></span></div>
          <label class="field-label">Defaults for agent sessions</label>
          <div class="form-grid">
            <select id="appContextSel"></select>
            <select id="appEncodingSel"><option value="utf-8">utf-8</option><option value="utf16le">utf16le</option><option value="latin1">latin1</option><option value="ascii">ascii</option></select>
          </div>
          <label class="field-label">Active modes</label>
          <div id="appModesBox" class="chips"></div>
          <div class="row" style="margin-top:10px">
            <label class="chip" style="cursor:pointer"><input type="checkbox" id="appLangAuto"> Auto-detect language servers from project files</label>
          </div>
          <div class="row" style="margin-top:14px">
            <button id="appDefaultsSave" type="button">Save Session Defaults</button>
          </div>
        </section>
        <section class="card" style="margin-top:16px">
          <div class="card-head"><div><h2>Storage &amp; data</h2><p class="card-sub">Where Marina keeps its files (read-only). Deep settings live in their own sections.</p></div></div>
          <div class="table-wrap"><table class="kv"><tbody id="appStorageBody"></tbody></table></div>
          <div class="row" style="margin-top:12px">
            <button class="btn-sm" type="button" data-goto="sec-policy">Policy</button>
            <button class="btn-sm" type="button" data-goto="sec-secrets">Security &amp; env</button>
            <button class="btn-sm" type="button" data-goto="sec-adapters">Adapters</button>
            <button class="btn-sm" type="button" data-goto="sec-tools">Tool toggles</button>
            <a class="btn btn-sm" id="appAuditExport2" href="/api/audit/export">Export audit JSONL</a>
          </div>
        </section>
        <section class="card" style="margin-top:16px">
          <div class="card-head"><div><h2>Reset &amp; clear data</h2><p class="card-sub">Destructive data actions. Reset tool usage keeps audit evidence; clearing audit permanently removes local audit JSONL files. Confirmations are required.</p></div><span class="inline-msg" id="appDataMsg" role="status"></span></div>
          <div class="row">
            <button class="btn-sm" id="appResetUsage" type="button">Reset tool usage</button>
            <button class="btn-sm danger" id="appClearAudit" type="button">Clear recent audit data</button>
            <button class="btn-sm" id="appClearStats" type="button">Clear token statistics</button>
          </div>
          <div class="row" style="margin-top:12px">
            <button class="btn-sm danger" id="appShutdownBtn" type="button">Shutdown server</button>
          </div>
        </section>
      </section>
      <!-- APP COMMANDS -->
      <section class="section" id="sec-app-commands">
        <div class="page-head">
          <div><div class="eyebrow">App</div><h1>App Commands</h1><p class="lead">Every prompt command Marina exposes over MCP to <b>all clients and contexts</b> — OpenCode displays them as <code>/marina:&lt;name&gt;</code> slash commands; other clients (Claude Code, Codex, VS Code, Copilot, JetBrains, ChatGPT…) receive the same prompts list. Context only changes export config, not this list.</p></div>
          <div class="page-head-actions"><span class="badge ok" id="appCommandsCount">&mdash;</span></div>
        </div>
        <div class="callout" style="margin-bottom:14px"><span aria-hidden="true">&#9888;</span><div><b>Restart to take effect (any client):</b> your client loads this list when its marina MCP session connects. After enabling/disabling adapters, changing modes, or adding/removing skills here, <b>restart/reconnect that client's marina MCP session</b> so its commands refresh. If this list gets very large (200+), command menus get slow — disable unused adapters in <b>Adapters</b> to shrink it.</div></div>
        <section class="card">
          <div class="card-head"><div><h2>Commands for All Contexts</h2><p class="card-sub">Same MCP prompts for every context/client (shown in OpenCode as <code>/marina:&lt;name&gt;</code>). Live from the current app state (enabled adapters, active modes, discovered skills). <span id="appCommandsContext"></span> Left box = available to add; right box = active commands (these reflect in OpenCode). Move commands between boxes to change what OpenCode receives. Toggles persist both lists in legacy 'adapter__raw' form (stable under suffix reassignment; without a config file, changes are session-only). Hand-written flat entries bind to the current listed owner and are order-dependent under collisions — prefer the legacy form. Reset to Default restores most-important-only.</p></div></div>
          <div class="toolbar">
            <div class="search-field">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input id="appCommandsSearch" placeholder="Filter commands&hellip;" autocomplete="off">
            </div>
            <button class="btn-sm danger" id="appCommandsReset" type="button" title="Back to default: only the most important commands active; all others move to Available to add (left box)">Reset to Default</button>
          </div>
          <div id="appCommandsBody"><p class="muted">Loading commands&hellip;</p></div>
        </section>
      </section>
      <!-- START HERE -->
      <section class="section" id="sec-start">
        <div class="page-head">
          <div>
            <div class="eyebrow">Start here</div>
            <h1>Coding with agents, made simple</h1>
            <p class="lead">Marina is a safe control panel between AI coding assistants ("agents") and your computer. This page explains the basics in plain language and shows what to do next. No coding background needed.</p>
          </div>
          <div class="page-head-actions"><span class="badge ok" id="startBadge">Local &amp; private</span></div>
        </div>
        <div class="card" id="startStatusCard">
          <div class="card-head">
            <div><h2>Your workspace at a glance</h2><p class="card-sub">Plain-language summary of what Marina sees right now. Nothing changes until you click a button.</p></div>
            <button class="btn-xs" type="button" id="startRefresh">Refresh summary</button>
          </div>
          <div class="start-status-grid">
            <div class="start-status"><div class="muted small">Active project (the folder your agent works in)</div><b id="startProject">Loading&hellip;</b><div class="muted small mono" id="startProjectPath"></div></div>
            <div class="start-status"><div class="muted small">Coding tools ready</div><b id="startTools">Loading&hellip;</b><div class="muted small">Actions your agent can call through Marina</div></div>
            <div class="start-status"><div class="muted small">Language helpers (autocomplete, errors, safe rename)</div><b id="startLsp">Loading&hellip;</b><div class="muted small">Optional extras; install what your coding language needs</div></div>
            <div class="start-status"><div class="muted small">Safety modes active</div><b id="startModes">Loading&hellip;</b><div class="muted small" id="startModesPlain"></div></div>
            <div class="start-status"><div class="muted small">Agent context preset</div><b id="startContext">Loading&hellip;</b><div class="muted small">Tells Marina which agent app you are using</div></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>What do I do first?</h2><p class="card-sub">Five small steps. You can stop after step 2 if you only want to try your current agent.</p></div></div>
          <div class="start-steps">
            <div class="start-step"><span class="step-num">1</span><h3>Choose your project</h3><p>The folder your agent will work in. The active project is shown at the top of the page and in the summary above.</p><button type="button" class="btn-xs" data-goto="sec-workspace">Open Projects &amp; modes</button></div>
            <div class="start-step"><span class="step-num">2</span><h3>Connect your agent</h3><p>Tell your AI app (OpenCode, Claude, etc.) to use Marina as its MCP server. Use the copyable notes if you are unsure.</p><button type="button" class="btn-xs" data-start-action="connect">Show connection help</button></div>
            <div class="start-step"><span class="step-num">3</span><h3>Prepare coding helpers</h3><p>Language servers add error checking, definitions and safe renames. Each server has an info button with setup help and one-click Install or Run.</p><button type="button" class="btn-xs" data-goto="sec-lsp">Open LSP servers</button></div>
            <div class="start-step"><span class="step-num">4</span><h3>Decide how much freedom</h3><p><b>interactive</b> asks before risky actions. <b>planning</b> is read-only (deny-list based: known mutating tools are blocked). <b>editing</b> lets the agent change files without asking. Beginners: start with interactive.</p><button type="button" class="btn-xs" data-goto="sec-workspace">Choose modes</button></div>
            <div class="start-step"><span class="step-num">5</span><h3>Try a safe tool</h3><p>No coding needed: open a tool in the Playground with example inputs and see what it returns. You can always cancel or close the page.</p><div class="start-step-actions"><button type="button" class="btn-xs" data-start-tool="workspace_get_current_config">Try a safe tool</button><button type="button" class="btn-xs" data-goto="sec-tools">Open Playground</button></div></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>Common coding tasks with agents</h2><p class="card-sub">Pick a task, copy the plain-English prompt to your agent, or click a tool name to try it yourself in the Playground.</p></div></div>
          <div class="workflow-grid" id="startWorkflows"></div>
        </div>
        <div class="card">
          <div class="card-head">
            <div><h2>Words explained simply (glossary)</h2><p class="card-sub">No coding background needed. Search any word you see in Marina.</p></div>
            <input id="glossarySearch" class="start-search" type="search" placeholder="Search words: agent, LSP, mode, policy..." aria-label="Search glossary">
          </div>
          <div class="glossary-grid" id="glossaryList"></div>
        </div>
        <div class="card" id="newbieHelpCard">
          <div class="card-head">
            <div><h2>Still not sure?</h2><p class="card-sub">Safe defaults: keep mode <b>interactive</b> to ask before risky actions, or <b>planning</b> for read-only help (deny-list based). You can change modes at any time; nothing is deleted when you switch.</p></div>
            <div class="row-actions"><button type="button" class="btn-sm" data-goto="sec-workspace">Open Projects &amp; modes</button><button type="button" class="btn-sm" data-start-action="connect">How to connect an agent</button></div>
          </div>
        </div>
      </section>
    </main>
    <footer class="footer">Marina &middot; MIT &middot; local only &middot; no telemetry</footer>
  </div>
</div>

<div id="modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
  <div class="modal-card modalCard">
    <div class="modal-head">
      <b id="modalTitle"></b>
      <button id="modalClose" class="icon-btn" type="button" aria-label="Close dialog" title="Close">&#10005;</button>
    </div>
    <div id="modalBody"></div>
  </div>
</div>

<div id="palette" class="palette hidden" role="dialog" aria-modal="true" aria-label="Command palette">
  <div class="palette-card">
    <div class="palette-head">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input id="paletteInput" placeholder="Jump to a section or search tools&hellip;" autocomplete="off" spellcheck="false" aria-label="Search sections and tools">
      <kbd>Esc</kbd>
    </div>
    <div id="paletteResults" class="palette-results"></div>
  </div>
</div>

<div id="toastWrap" class="toast-wrap" aria-live="polite" aria-atomic="false"></div>

<script>
const $=s=>document.querySelector(s);
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
let TOOLS=[];let AUDIT=[];let LAST_CALL=null;let CONFIG_OBJ={};let LAST_STATUS={};let ADAPTERS=[];let LAST_USAGE=null;let CURRENT_PROJECT_NAME='';let PLAYGROUND_SEQ=0;
let SERVER_STOPPED=false;let USAGE_TIMER=null;
let TOKEN='';try{TOKEN=new URLSearchParams(location.search).get('token')||'';}catch(e){TOKEN='';}
if(TOKEN){try{sessionStorage.setItem('marina.dashboard.token',TOKEN);}catch(e){}try{if(history.replaceState)history.replaceState(null,'',location.pathname+location.hash);}catch(e){}}else{try{TOKEN=sessionStorage.getItem('marina.dashboard.token')||'';}catch(e){TOKEN='';}}
function wireAuditDownload(id){const el=document.getElementById(id);if(!el)return;el.addEventListener('click',async function(ev){if(!TOKEN)return;ev.preventDefault();try{const r=await fetch('/api/audit/export',{headers:{'x-marina-token':TOKEN}});if(!r.ok)throw new Error(String(r.status));const b=await r.blob();const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download='marina-audit.jsonl';document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u);},1000);}catch(e){toast('Audit download failed: '+e.message,'err');}});}
wireAuditDownload('auditExport');wireAuditDownload('appAuditExport2');
async function j(u,o){const h=Object.assign({'x-marina-token':TOKEN},(o&&o.headers)||{});const opts=Object.assign({},o||{},{headers:h});const r=await fetch(u,opts);if(!r.ok)throw new Error(r.status+' '+await r.text());return r.json();}

/* ---------- Theme ---------- */
const SUN_SVG='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON_SVG='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5z"/></svg>';
function applyTheme(t){
  document.documentElement.setAttribute('data-theme',t);
  try{localStorage.setItem('marina-theme',t);}catch(e){}
  const b=$('#themeBtn');
  if(b){b.innerHTML=t==='light'?MOON_SVG:SUN_SVG;b.title=t==='light'?'Switch to dark theme':'Switch to light theme';}
}
(function(){let t='dark';try{const s=localStorage.getItem('marina-theme');if(s==='light'||s==='dark')t=s;}catch(e){}applyTheme(t);})();
$('#themeBtn').onclick=function(){applyTheme(document.documentElement.getAttribute('data-theme')==='light'?'dark':'light');};

/* ---------- Toast ---------- */
function toast(msg,kind){
  const w=$('#toastWrap');if(!w)return;
  const el=document.createElement('div');el.className='toast '+(kind||'');el.textContent=String(msg||'');
  w.appendChild(el);
  setTimeout(function(){el.classList.add('out');setTimeout(function(){try{el.remove();}catch(e){}},240);},3200);
}

/* ---------- Helpers ---------- */
function pathBasename(p){const s=String(p||'');const parts=s.split(/[\\/]+/).filter(Boolean);return parts[parts.length-1]||s;}
function fmtUptime(sec){sec=Number(sec)||0;if(sec<60)return sec+'s';const m=Math.floor(sec/60);if(m<60)return m+'m '+(sec%60)+'s';const h=Math.floor(m/60);return h+'h '+(m%60)+'m';}
function badgeFor(status){if(status==='ready')return '<span class="badge ok">ready</span>';if(status==='disabled')return '<span class="badge">disabled</span>';if(status==='error')return '<span class="badge bad">error</span>';return '<span class="badge warn">'+esc(status||'unknown')+'</span>';}
async function copyText(text,label){
  try{
    if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(String(text));}
    else{const ta=document.createElement('textarea');ta.value=String(text);document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();}
    toast(label||'Copied to clipboard','ok');
  }catch(e){toast('Copy failed: '+e.message,'bad');}
}

/* ---------- Navigation ---------- */
let navOpenSectionId='sec-overview';
function applyNavSectionVisibility(){
  const locked=NAV_HIGHLIGHT_MODE==='click';
  document.body.classList.toggle('nav-lock-sections',locked);
  document.querySelectorAll('.section[id]').forEach(function(s){s.classList.toggle('nav-open',!locked||s.id===navOpenSectionId);});
}
function setActiveNav(id){
  document.querySelectorAll('.nav-link').forEach(function(a){
    const key=a.dataset.nav||a.getAttribute('href').replace(/^#/,'');
    const on=key===id;
    a.classList.toggle('active',on);
    if(on)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  if(document.getElementById(id))navOpenSectionId=id;
  applyNavSectionVisibility();
}
function closeSidebar(){const sb=$('#sidebar');if(sb)sb.classList.remove('open');const bd=$('#sidebarBackdrop');if(bd)bd.classList.remove('show');}
let navScrollLockUntil=0;
let NAV_HIGHLIGHT_MODE=(function(){try{return localStorage.getItem('marina.navHighlight')==='click'?'click':'scroll';}catch(e){return 'scroll';}})();
function rememberNavHighlight(mode){NAV_HIGHLIGHT_MODE=mode==='click'?'click':'scroll';try{localStorage.setItem('marina.navHighlight',NAV_HIGHLIGHT_MODE);}catch(e){}applyNavSectionVisibility();}
function goSection(id){const el=document.getElementById(id);if(!el)return;navScrollLockUntil=Date.now()+6000;setActiveNav(id);closeSidebar();el.scrollIntoView({behavior:'smooth',block:'start'});if(id==='sec-advanced-stats')loadAdvancedStatsSection();if(id==='sec-spec-kit')loadSpecKit();}
document.querySelectorAll('.nav-link').forEach(function(a){
  a.addEventListener('click',function(ev){ev.preventDefault();goSection(this.getAttribute('href').slice(1));});
});
$('#menuBtn').onclick=function(){$('#sidebar').classList.toggle('open');$('#sidebarBackdrop').classList.toggle('show');};
$('#sidebarBackdrop').onclick=closeSidebar;

/* ---------- Status / Overview ---------- */
function updateUsageKpis(){
  const st=(LAST_STATUS&&LAST_STATUS.stats)||{};
  const up=st.uptimeSec||0;
  const has=!!(LAST_USAGE&&Number.isFinite(Number(LAST_USAGE.total)));
  const total=has?Number(LAST_USAGE.total):(st.calls||0);
  const errors=has?Number(LAST_USAGE.errors):(st.errors||0);
  const source=has&&LAST_USAGE.source?(LAST_USAGE.source==='audit'?' · persisted':' · live'):'';
  if($('#stats'))$('#stats').textContent='calls '+total+' · errors '+errors+' · up '+up+'s';
  if($('#kpiCalls'))$('#kpiCalls').textContent=total;
  if($('#kpiCallsSub'))$('#kpiCallsSub').textContent=errors+' error'+(errors===1?'':'s')+source;
}
function healthHint(error){
  const s=String(error||'').toLowerCase();
  if(/401|403|unauthori[sz]ed|authentication|forbidden|auth required|oauth|invalid token/.test(s)){
    return {title:'Authentication required',fix:'Add the missing credentials (token or OAuth session) under Security & env or Edit settings -> Environment, then click Refresh. Remote OAuth-only adapters should usually stay disabled in Marina if handled by another client.'};
  }
  if(/missing|not set|required env|environment variable|api[_-]?key|no token/.test(s)){
    return {title:'Missing credentials or environment variable',fix:'Open Security & env or Edit settings -> Environment, add the required variable (or add its file path under Security & env), save, then click Refresh.'};
  }
  if(/enoent|no such file|command not found|not recognized|spawn|executable|binary/.test(s)){
    return {title:'Executable or package not found',fix:'Open Edit settings and verify Command, Executable, Arguments and Working directory. Run "marina install-adapters" for external adapters, or disable the adapter if unused.'};
  }
  if(/econnrefused|connection refused|enotfound|getaddrinfo|fetch failed|network|unreachable|connect/.test(s)){
    return {title:'Endpoint or dependency unreachable',fix:'Start the target service (or fix the URL/host/port in Edit settings), verify network access and credentials, then click Refresh.'};
  }
  if(/etimedout|timed out|timeout/.test(s)){
    return {title:'Adapter timed out',fix:'Increase Timeout (ms) in Edit settings, confirm the endpoint is responsive, or disable the adapter.'};
  }
  if(/eaddrinuse|address already in use|port/.test(s)){
    return {title:'Port or address conflict',fix:'Stop the process using that port or change the URL/port in Edit settings, then click Refresh.'};
  }
  if(/invalid json|parse|syntax|protocol|mcp error/.test(s)){
    return {title:'Invalid response or configuration',fix:'Verify the URL/Command points to a valid MCP server and the adapter settings are correct; inspect the error above and save again.'};
  }
  if(/crash|exited|closed|disconnect|eof|killed/.test(s)){
    return {title:'Adapter process stopped',fix:'Check Command/Arguments and dependencies in Edit settings, restart by saving, or disable the adapter if unused.'};
  }
  return {title:'Adapter reported an error',fix:'Review the error above, adjust Adapter settings (or credentials), then click Refresh. Disable the adapter if it is not needed.'};
}
function renderHealthIssues(adapters){
  const box=$('#healthIssues'),list=$('#healthIssueList'),count=$('#healthIssuesCount');
  if(!box||!list)return;
  const failing=(adapters||[]).filter(function(a){return a.status==='error' || a.status==='quarantined';});
  if(!failing.length){box.classList.add('hidden');list.innerHTML='';if(count)count.textContent='';return;}
  box.classList.remove('hidden');
  if(count)count.textContent=failing.length+' adapter'+(failing.length===1?'':'s')+' need'+(failing.length===1?'s':'')+' attention';
  list.innerHTML=failing.map(function(a){
    const h=healthHint(a.error||('Adapter status: '+String(a.status||'unknown')));
    const badgeKind=(a.status==='quarantined')?'warn':'bad';
    return '<div class="health-issue" data-id="'+esc(a.id)+'">'
      +'<div class="health-issue-head"><span class="badge '+badgeKind+'">'+esc(a.id)+'</span><span class="health-issue-title">'+esc(h.title)+'</span><span class="muted small">'+esc(a.kind||'')+(a.distribution?' · '+esc(a.distribution):'')+(a.status==='quarantined'?' · quarantined':'')+'</span></div>'
      +'<div class="health-issue-error">'+esc(String(a.error||('Adapter status: '+String(a.status||'unknown'))))+'</div>'
      +'<div class="health-issue-fix"><b>Fix:</b> '+esc(h.fix)+'</div>'
      +'<div class="health-issue-actions"><button type="button" class="btn-xs" data-act="health-edit" data-id="'+esc(a.id)+'">Edit settings</button><button type="button" class="btn-xs" data-act="health-open-adapters" data-id="'+esc(a.id)+'">View in Adapters</button><button type="button" class="btn-xs danger" data-act="health-disable" data-id="'+esc(a.id)+'">Disable adapter</button></div>'
      +'</div>';
  }).join('');
}
async function loadStatus(){
  const d=await j('/api/status');LAST_STATUS=d;
  ADAPTERS=d.adapters||[];
  renderAdapters();
  const ready=ADAPTERS.filter(function(a){return a.status==='ready';}).length;
  const errors=ADAPTERS.filter(function(a){return a.status==='error' || a.status==='quarantined';}).length;
  const disabled=ADAPTERS.filter(function(a){return a.status==='disabled';}).length;
  const st=d.stats||{};
  $('#ver').textContent='Multi Tool V'+(d.version||'1.0.0');
  $('#verFoot').textContent=d.version||'';
  const proj=pathBasename(d.projectDir||'')||'No project';
  CURRENT_PROJECT_NAME=proj==='No project'?'':proj;
  $('#topProject').textContent=proj;$('#topProject').title=d.projectDir||'';
  $('#kpiAdapters').textContent=ready;
  $('#kpiAdaptersSub').textContent=(disabled?disabled+' disabled · ':'')+(errors?errors+' error · ':'')+ADAPTERS.length+' total';
  $('#kpiUptime').textContent=fmtUptime(st.uptimeSec||0);
  updateUsageKpis();
  const healthOk=errors===0&&ready>0;
  const healthWarn=errors===0&&ready===0;
  const dotCls='status-dot '+(healthOk?'ok':(healthWarn?'warn':'bad'));
  $('#healthDot').className=dotCls;$('#healthDotCard').className=dotCls;
  const label=healthOk?'Operational':(healthWarn?'Initializing':'Degraded');
  const topLabel=(healthOk||healthWarn)?label:(label+' · '+errors+' issue'+(errors===1?'':'s'));
  $('#healthText').textContent=topLabel;$('#healthTextCard').textContent=topLabel;
  const sp=$('#statusPill');
  if(sp)sp.title=healthOk?'Runtime health: Operational - click for System Health':(healthWarn?'Runtime health: Initializing':'Runtime health: '+errors+' adapter issue'+(errors===1?'':'s')+' - click for System Health details');
  const rb=$('#runtimeBadge');
  if(rb){rb.className='badge '+(healthOk?'ok':(healthWarn?'warn':'bad'));rb.innerHTML='<span class="dot '+(healthOk?'ok':(healthWarn?'warn':'bad'))+'"></span> '+label+((healthOk||healthWarn)?'':' · '+errors+' issue'+(errors===1?'':'s'));}
  const ha=$('#healthAdapters');if(ha)ha.textContent=ready+' ready · '+disabled+' disabled · '+ADAPTERS.length+' total';
  const hab=$('#healthAdaptersBadge');if(hab){hab.className='badge '+(healthOk?'ok':'bad');hab.textContent=healthOk?'healthy':(healthWarn?'starting':'attention');}
  $('#adapterSummary').textContent=ADAPTERS.length+' adapters · '+ready+' ready'+(errors?' · '+errors+' error':'');
  renderHealthIssues(ADAPTERS);
  renderCurrentConfig(d);
}
$('#statusPill').addEventListener('click',function(){goSection('sec-overview');setTimeout(function(){const h=$('#healthCard');if(h)h.scrollIntoView({behavior:'smooth',block:'center'});},260);});
$('#statusPill').addEventListener('keydown',function(ev){if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();this.click();}});
$('#healthOpenAdapters').onclick=function(){goSection('sec-adapters');};
$('#healthIssueList').addEventListener('click',async function(ev){
  const edit=ev.target.closest('button[data-act="health-edit"]');
  if(edit){const id=edit.dataset.id;const meta=ADAPTERS.find(function(a){return a.id===id;})||{};openAdapterEditor(id,meta,false);return;}
  const open=ev.target.closest('button[data-act="health-open-adapters"]');
  if(open){const id=open.dataset.id;$('#adapterFilter').value=id;renderAdapters();goSection('sec-adapters');setTimeout(function(){const host=$('#adapters');if(!host)return;const row=Array.prototype.slice.call(host.querySelectorAll('button[data-act="adapter-cfg"]')).find(function(b){return b.dataset.id===id;});if(row&&row.focus)row.focus();},450);return;}
  const dis=ev.target.closest('button[data-act="health-disable"]');
  if(dis){const id=dis.dataset.id;dis.disabled=true;try{await j('/api/adapters/'+encodeURIComponent(id),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:false})});toast('Adapter disabled: '+id,'ok');await refresh();}catch(e){toast('Disable failed: '+e.message,'bad');dis.disabled=false;}return;}
});
function adapterRank(a){
  const kind=String(a.kind||'').toLowerCase();
  const dist=String(a.distribution||'').toLowerCase();
  if(kind==='own'||dist==='own')return 0;
  if(dist==='local-custom'||kind==='local-custom')return 1;
  return 2;
}
function renderAdapters(){
  const q=($('#adapterFilter')&&$('#adapterFilter').value||'').toLowerCase();
  const list=ADAPTERS.filter(function(a){return !q||String(a.id||'').toLowerCase().includes(q)||String(a.kind||'').toLowerCase().includes(q)||String(a.distribution||'').toLowerCase().includes(q)||String(a.status||'').toLowerCase().includes(q);})
    .sort(function(a,b){const ra=adapterRank(a),rb=adapterRank(b);if(ra!==rb)return ra-rb;return String(a.id||'').localeCompare(String(b.id||''));}); // own adapters always first (local-custom, then external)
  $('#adapters').innerHTML=list.map(function(a){
    return '<tr><td><b>'+esc(a.id)+'</b></td><td>'+badgeFor(a.status)+'</td><td>'+esc(a.kind||'')+'</td><td>'+esc(a.tools)+'</td><td>'+esc(a.risk||'')+'</td><td class="muted">'+esc(a.distribution||'')+'</td><td class="muted">'+(a.error?'<span class="badge bad">'+esc(String(a.error).slice(0,120))+'</span>':'&mdash;')+'</td><td class="nowrap"><span class="row-actions nowrap"><button data-act="adapter" data-id="'+esc(a.id)+'" data-enable="'+(a.status==='disabled'?'1':'0')+'" style="min-width:64px">'+(a.status==='disabled'?'Enable':'Disable')+'</button><button data-act="adapter-cfg" data-id="'+esc(a.id)+'" style="min-width:48px">Edit</button></span></td></tr>';
  }).join('')||'<tr><td colspan="8" class="muted">No adapters match this filter.</td></tr>';
}
function renderCurrentConfig(d){
  const cc=d.currentConfig||{};const proj=cc.activeProject||{};
  $('#cfgVersion').textContent=cc.version||d.version||'';
  $('#cfgProject').textContent=(proj.name||pathBasename(d.projectDir||''))+(proj.path||d.projectDir?' ('+(proj.path||d.projectDir)+')':'');
  $('#cfgInterface').textContent=cc.interface||'tools';
  const extList=cc.externalAdapters||[];
  $('#cfgBackend').innerHTML=esc(cc.backendLabel||((cc.backend||'mcp')==='mcp'?'MCP (own)':String(cc.backend||'')))+' <span class="muted">· own adapters '+esc(cc.ownReady==null?'':cc.ownReady)+'/'+esc(cc.ownAdapters==null?'':cc.ownAdapters)+(extList.length?' · external '+esc(cc.externalEnabled||0)+' on / '+esc(cc.externalDisabled||0)+' off':'')+'</span>';
  $('#cfgExternal').innerHTML=extList.length?extList.map(function(e){const state=e.enabled?'on':'off';const rep=e.replicaComplete&&e.replica?' <span class="chip-own" title="Complete own replica (clean-room) — external fallback not needed">own replica: '+esc(e.replica)+'</span>':'';return '<span class="chip '+(e.enabled?'chip-on':'chip-off')+'" title="'+esc(e.note||'')+'"><span class="chip-dot"></span><button data-act="ext-toggle" data-id="'+esc(e.id)+'" data-enable="'+(e.enabled?'0':'1')+'" title="Toggle external MCP '+esc(e.id)+'">'+esc(e.id)+': '+state+'</button>'+rep+'</span>';}).join(''):'<span class="muted">no external MCP configured</span>';
  $('#cfgExtNote').textContent=extList.length?'Click a pill to toggle an external fallback adapter. If a pill shows an own replica chip, that MCP is fully covered by a Marina own adapter — leaving the external off is OK (the own replica is used); turning it on is also fine as a fallback.':'';
  renderLanguageChips(cc.languageServers||[]);
  const langAutoEl=$('#langAuto');if(langAutoEl)langAutoEl.checked=cc.languageServersAuto!==false;
  const detected=cc.languageServersDetected||[];
  const detCounts=cc.languageServersDetectedCounts||{};
  const langDet=$('#langDetected');
  if(langDet){
    if(detected.length){
      const top=detected.slice(0,8).map(function(l){return l+(detCounts[l]!=null?' ('+detCounts[l]+')':'');}).join(' · ');
      langDet.innerHTML='<b style="color:var(--fg)">Detected '+detected.length+' language'+(detected.length===1?'':'s')+':</b> '+esc(top)+(detected.length>8?' <span class="muted">· +'+(detected.length-8)+' more</span>':'');
      langDet.title='Detected from project files: '+detected.map(function(l){return l+(detCounts[l]!=null?' ('+detCounts[l]+')':'');}).join(', ');
    } else { langDet.textContent='No language files detected in the active project yet.'; langDet.title=''; }
  }
  const syncBtn=$('#langSync');if(syncBtn)syncBtn.title='Detected from project files: '+(detected.length?detected.map(function(l){return l+(detCounts[l]!=null?' ('+detCounts[l]+')':'');}).join(', '):'none')+' — click to sync languageServers (reference hints only; no downloads or external LSP started)';
  $('#cfgContext').textContent=cc.context||d.context||'';
  const modes=cc.activeModes||(cc.mode?[cc.mode]:[]);
  $('#cfgModes').textContent=modes.join(', ')||d.mode||'';
  if(typeof MODE_ACTIVE!=='undefined'){MODE_ACTIVE=modes.slice();renderModeChips();}
  $('#cfgEncoding').textContent=cc.fileEncoding||'utf-8';
  $('#cfgFile').textContent=cc.configPath||'(in-memory defaults)';
  $('#cfgGlobalFile').textContent=d.globalConfigPath||cc.globalConfigPath||'';
  const extOn=Number(cc.externalEnabled)||0;const extOff=Number(cc.externalDisabled)||0;
  if($('#kpiExternal'))$('#kpiExternal').textContent=extOn+' on / '+extOff+' off';
  if($('#kpiExternalSub'))$('#kpiExternalSub').textContent=(cc.replicatedExternal||0)+' own replicas';
  if($('#healthBackend'))$('#healthBackend').textContent=(cc.backendLabel||'MCP (own)')+' · own '+(cc.ownReady==null?0:cc.ownReady)+'/'+(cc.ownAdapters==null?0:cc.ownAdapters)+' · external '+extOn+' on';
  if($('#healthPolicy')){const pol=d.policy||{};const rules=pol.perTool&&typeof pol.perTool==='object'?Object.keys(pol.perTool).length:0;$('#healthPolicy').textContent='Default '+(pol.default||'allow')+' · '+rules+' per-tool rule'+(rules===1?'':'s');const pb=$('#healthPolicyBadge');if(pb){pb.textContent='enforced';pb.className='badge '+(pol.default==='deny'||rules>0?'ok':'warn');pb.title='Policy is enforced by Marina router before every tool call';}}
  if($('#healthMemory')){const n=d.memoryNotes==null?0:d.memoryNotes;$('#healthMemory').textContent=n+' note'+(n===1?'':'s')+' stored locally';const mb=$('#healthMemoryBadge');if(mb){mb.textContent=n?('local · '+n):'local';mb.title='Persistent memory store under $MARINA_HOME/memory.json';}}
  if($('#lspSummary')&&typeof j==='function'){j('/api/lsp/status').then(function(lsp){const el=$('#lspSummary');if(!el)return;if(!lsp||!lsp.ok||lsp.enabled===false){el.innerHTML='<span class="badge" style="background:rgba(245,158,11,.12);color:#d97706;border-color:rgba(245,158,11,.25)">LSP adapter not enabled</span>';el.title='Enable the own lsp adapter in Adapters for language-server queries';return;}const servers=lsp.servers||[];const enabled=servers.filter(function(s){return s.enabled;}).length;const avail=(lsp.available||[]).length;const running=(lsp.running||[]).map(function(x){return x.id;});const missing=(lsp.missing||[]).map(function(m){return m.id;});const availColor=avail>0?'#16a34a':'#d97706';el.innerHTML='<span style="display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px"><span class="badge" style="background:rgba(59,130,246,.10);color:var(--accent);border-color:rgba(59,130,246,.25)">LSP servers</span><b style="color:'+availColor+'">'+avail+'/'+enabled+' available</b><span class="muted">·</span><span>'+(running.length?'<b style="color:#16a34a">Running:</b> '+esc(running.join(', ')):'<span class="muted">Idle (lazy start)</span>')+'</span></span>';el.title='Available: '+(lsp.available||[]).join(', ')+(missing.length?' | Missing: '+missing.join(', '):'')+' — 69 LSP tools: status, code-intelligence, project diagnostics summary, multi-server diagnostics/semantics, semantic-token deltas, link resolve, LSP-backed file create/rename/delete + WorkspaceEdit engine + organize/fix-all refactors, navigation/symbols, completion, code actions, guarded preview/apply refactors (apply:true required), smoke matrix';}).catch(function(){});}
}
$('#adapterFilter').oninput=renderAdapters;

function renderTools(){
  const q=($('#toolFilter').value||'').toLowerCase();
  const prev=$('#toolSel').value;
  const list=TOOLS.filter(t=>!q||t.name.toLowerCase().includes(q)||(t.description||'').toLowerCase().includes(q));
  $('#toolSel').innerHTML=list.map(t=>'<option value="'+esc(t.name)+'">'+esc(t.name)+'</option>').join('');
  if(prev&&list.some(t=>t.name===prev))$('#toolSel').value=prev;
  showHint();
}
async function loadTools(){
  const d=await j('/api/tools');TOOLS=d.tools||[];renderTools();
  if($('#kpiTools'))$('#kpiTools').textContent=TOOLS.length;
  if($('#kpiToolsSub'))$('#kpiToolsSub').textContent=ADAPTERS.filter(a=>a.status==='ready').length+' ready adapters';
  if($('#toolCountPill'))$('#toolCountPill').textContent=TOOLS.length+' tools';
}
function showHint(){
  const t=TOOLS.find(x=>x.name===$('#toolSel').value);
  if(!t){$('#toolHint').textContent='No tool selected. Adjust the filter or check adapter status.';return;}
  const desc=t.description||'No description provided.';
  const isLong=desc.length>240;
  $('#toolHint').innerHTML='<b class="mono">'+esc(t.name)+'</b> — '+esc(desc.slice(0,isLong?240:400))+(isLong?'…':'');
}
function playgroundIsMutatingTool(tool){
  const n=String((tool&&typeof tool==='object'?tool.name:tool)||'').toLowerCase();
  if(/^spec_kit_/.test(n))return !/^spec_kit_(status|workflows|templates|analyze|implement)$/.test(n);
  if(/^(skills_)/.test(n))return false;
  if(/^(github|git_own)_(get|list|search)_/.test(n))return false;
  if(/^posthog_own_/.test(n))return false;
  if(/^(deps_audit_scan_install_scripts|flutter_dart_format_check)$/.test(n))return false;
  return /write|edit|delete|remove|move|copy|create|update|patch|rename|insert|replace|apply|run_|exec|send|post_|post$|(^|_)kill(_|$)|(^|_)stop(_|$)|start_|restart|install|set_|_set$|toggle|mark_|complete|upload|publish|push|commit$|merge(?!_base)|checkout|reset|format|trigger|fork|comment$|save|_del$|_add$|_delete$|_write$|_save$|specify|bugfix|assess|clarify|tasks$|plan$|checklist|implement|constitution|pub_get|dart_fix|_clean$|activate|screenshot|(^|_)run($|_)|(^|_)add(_|$)/.test(n);
}
function playgroundCurrentProject(){
  try{ if(typeof CURRENT_PROJECT_NAME!=='undefined'&&CURRENT_PROJECT_NAME)return CURRENT_PROJECT_NAME; }catch(_){}
  return 'delivery_app';
}
function playgroundActiveSpecFeature(){
  try{
    const sk=ECO_STATE&&ECO_STATE.specKit;
    const af=sk&&((sk.state&&sk.state.activeFeature)||sk.activeFeature);
    if(af)return String(af);
  }catch(_){}
  return '';
}
function exampleValue(prop,key,toolName){
  if(!prop||typeof prop!=='object')return '';
  if(prop.default!==undefined&&prop.default!==null&&typeof prop.default!=='object')return prop.default;
  if(Array.isArray(prop.enum)&&prop.enum.length)return prop.enum[0];
  const branches=Array.isArray(prop.anyOf)?prop.anyOf:(Array.isArray(prop.oneOf)?prop.oneOf:null);
  if(branches){
    for(const b of branches){
      if(!b||typeof b!=='object'||b.type==='null')continue;
      const bv=exampleValue(b,key,toolName);
      if(bv!==''&&bv!==null&&bv!==undefined)return bv;
    }
  }
  const k=String(key||'').toLowerCase();
  const toolLike=typeof toolName==='object'&&toolName?toolName:{name:String(toolName||'')};
  const tn=String(toolLike.name||'').toLowerCase();
  if(prop.type==='boolean')return false;
  if(prop.type==='number'||prop.type==='integer'){
    if(/^(line|lineno|startline|endline|row|index|page|pagenum|pagenumber)$/.test(k))return 1;
    if(/^(character|char|col|column|ch)$/.test(k))return 1;
    if(k==='offset')return 0;
    if(k==='width')return 1280;
    if(k==='height')return 720;
    if(k==='quality')return 80;
    if(/(^|_)id$|^id$|number|runid|pullnumber/.test(k))return 1;
    if(/limit|count|max|size|pagesize|per_page|perpage|page_size|depth/.test(k))return 10;
    if(/timeout/.test(k))return 5000;
    if(/port/.test(k))return 3000;
    return 0;
  }
  if(Array.isArray(prop.items)||prop.type==='array'){
    if(k==='paths')return ['README.md'];
    if(k==='files'){
      if(/^github_push_files$/.test(tn))return [{path:'marina-example.txt',content:'Hello from Marina'}];
      if(/node_check/.test(tn))return ['server.js'];
      return playgroundIsMutatingTool(toolLike)?['marina-example.txt']:['README.md'];
    }
    if(k==='values')return ['Example'];
    if(k==='ids')return /figma/.test(tn)?['1:2']:['1'];
    if(k==='requests')return [{url:'https://example.com',method:'GET'}];
    if(k==='fields')return [{target:'body',name:'Example field',type:'textbox',value:'Hello from Marina'}];
    return [];
  }
  if(prop.type==='object'){
    if(k==='range')return {start:{line:1,character:1},end:{line:1,character:1}};
    if(k==='color')return {red:1,green:0,blue:0,alpha:1};
    if(k==='files'&&/github_create_gist/.test(tn))return {'marina-example.txt':{content:'Hello from Marina'}};
    return {};
  }
  if(prop.type==='null')return null;
  if(k==='from'&&/log/.test(tn))return 'HEAD~1';
  if(tn==='code_memory_graph_path'&&k==='from')return 'lib/main.dart';
  if(tn==='code_memory_graph_path'&&k==='to')return 'lib/backend/server.js';
  if((k==='from'||k==='to'||k==='node')&&/graph/.test(tn))return 'Example';
  const isPathLike=(k==='path'||k==='filepath'||k==='file'||k==='filename'||k==='targetpath'||k==='oldpath'||k==='newpath'||k==='source'||k==='destination'||k==='patha'||k==='pathb'||k==='left'||k==='right'||k==='from'||k==='to');
  if(isPathLike){
    if(/dir_diff/.test(tn)&&(k==='left'||k==='right'))return '.';
    if(/^lsp_safe_delete$/.test(tn))return 'lib/main.dart';
    if(/delete|remove/.test(tn))return 'marina-example.txt';
    if(/compare_files/.test(tn)&&(k==='patha'||k==='pathb'))return k==='pathb'?'lib/main.dart':'README.md';
    if(/screenshot/.test(tn))return 'marina-screenshot.png';
    if(/package_info|list_package_scripts/.test(tn))return 'package.json';
    if(/lockfile|sbom/.test(tn))return 'package-lock.json';
    if(/search_files/.test(tn)&&k==='path')return '.';
    if(/^file_tools_(find_large_files|find_empty_files|count_files_by_type|find_files|find_files_not_matching|find_files_by_extension)/.test(tn))return '.';
    if(/^context_stats_/.test(tn)&&k==='path')return '.';
    if(/^code_tools_/.test(tn)&&k==='path'&&!/file_outline|inspect_file|file_outline|debug_symbol/.test(tn))return '.';
    if(/^dev_tools_list_env_keys/.test(tn)&&k==='path')return '.';
    if(/^github_/.test(tn))return playgroundIsMutatingTool(toolLike)?'marina-example.txt':'README.md';
    if(/^filesystem_(create_directory|mkdir)$/.test(tn)&&k==='path')return 'marina-example-dir';
    if(/^lsp_/.test(tn)){
      if(/rename_file/.test(tn))return (k==='targetpath'||k==='newpath')?'marina-renamed.txt':'marina-example.txt';
      if(/move_symbol/.test(tn))return (k==='targetpath'||k==='newpath')?'lib/marina-example-moved.dart':'lib/main.dart';
      if(/create_file/.test(tn))return 'marina-new-file.txt';
      return 'lib/main.dart';
    }
    if(playgroundIsDirTool(toolLike))return '.';
    if(playgroundIsMutatingTool(toolLike))return (k==='destination'||k==='to'||k==='targetpath'||k==='newpath'||k==='pathb')?'marina-renamed.txt':'marina-example.txt';
    if(/^(lsp_|semantic_|code_tools_|marina_inline_symbol)/.test(tn)||tn.includes('flutter')||tn.includes('dart'))return 'lib/main.dart';
    return 'README.md';
  }
  if(k==='dir'||k==='directory'||k==='root'||k==='folder'||k==='cwd'||k==='dirpath'){
    if(/screenshot/.test(tn))return 'marina-screenshot.png';
    return '.';
  }
  if(k==='content'||k==='text'||k==='message'||k==='body'){
    if(/^git_own_commit$/.test(tn)&&k==='message')return 'Example commit from Marina';
    if(/^git_own_search_commits$/.test(tn)&&k==='text')return 'const';
    return 'Hello from Marina';
  }
  if(k==='value')return 'example-value';
  if(k==='owner'||k==='username'||k==='user')return /^github_(get_latest_release|list_releases|list_tags|get_languages)$/.test(tn)?'cli':'octocat';
  if(k==='org')return /list_org_repos/.test(tn)?'github':(/^sentry_/.test(tn)?'my-org':'octocat');
  if(k==='repo'||k==='repository')return /^github_(get_latest_release|list_releases|list_tags|get_languages)$/.test(tn)?'cli':'hello-world';
  if(k==='url'||k==='baseurl'||k==='endpoint')return 'https://example.com';
  if(k==='command'||k==='shell'||k==='cmd'){
    if(/^fast_anything_/.test(tn))return 'doctor';
    return /redis/.test(tn)?'PING':'echo marina-example';
  }
  if(k==='sql'||k==='querystring')return 'SELECT 1 AS ok';
  if(k==='query'||k==='search'||k==='keyword'||k==='term'){
    if(k==='query'&&tn==='db_query_query')return 'SELECT 1 AS ok';
    if(k==='query'&&tn==='posthog_own_query')return 'SELECT 1';
    if(/symbol|call_graph|lsp_find_symbol|workspace_symbols|graph_search/.test(tn))return 'main';
    if(/search_issues/.test(tn))return 'marina is:issue';
    if(/filesystem_search_files/.test(tn))return 'the';
    return /search_files|search_for_pattern/.test(tn)?'the':'marina';
  }
  if(k==='pattern'||k==='filepattern'||k==='glob'){
    if(/find_file$|file_tools_find_files$|filesystem_find_file$|marina_find_file$/.test(tn)||k==='filepattern'||k==='glob')return '*.md';
    if(/search_for_pattern/.test(tn))return 'the';
    return 'example';
  }
  if(k==='name'||k==='title'){
    if(/spec_kit_templates/.test(tn))return 'spec';
    if(/spec_kit_checklist/.test(tn))return 'quality';
    if(/^skills_get$/.test(tn))return 'marina-api-design';
    if(/^github_create_repository$/.test(tn))return 'marina-example-repo';
    if(/(^|_)project_write$/.test(tn))return 'marina-example-note';
    if(/^deps_audit_(query_osv|package)$/.test(tn))return 'express';
    if(/type_hierarchy/.test(tn))return 'MyApp';
    if(/^(semantic_|code_tools_|workspace_|marina_)/.test(tn)&&/symbol|call_graph|type_hierarchy|debug_symbol|implementations|find_declaration|referencing_symbols|find_symbol|search_symbols|safe_delete/.test(tn))return 'main';
    if(/list_processes/.test(tn))return 'node';
    return 'Example';
  }
  if(k==='branch'){
    if(/^github_/.test(tn)&&/create_branch|delete_branch/.test(tn))return 'marina-example-branch';
    return /^github_/.test(tn)?'master':'main';
  }
  if(k==='tree_sha'||k==='ref')return /^github_/.test(tn)?'master':'main';
  if(k==='tag')return 'v1.0.0';
  if(k==='key')return /press_key/.test(tn)?'Enter':'example-key';
  if(k==='expression')return '1+1';
  if(k==='ext'||k==='extension')return 'md';
  if(k==='selector'||k==='target'||k==='starttarget'||k==='endtarget')return /browser|playwright/.test(tn)?'body':'';
  if(k==='function')return '() => document.title';
  if(k==='code')return /playwright/.test(tn)?'async (page) => await page.title()':(/repl/.test(tn)?'1+1':'1+1');
  if(k==='thought')return 'Example thought';
  if(k==='task')return 'Example task';
  if(k==='error')return 'TypeError: example failure';
  if(k==='oldtext'||k==='old_text'||k==='oldstring'||k==='old_string'||k==='needle'||k==='find')return 'Hello from Marina';
  if(k==='newtext'||k==='new_text'||k==='newstring'||k==='new_string'||k==='replacement')return 'Hello, I am learning Marina!';
  if(k==='patch')return ['--- /dev/null','+++ b/marina-patch-example.txt','@@ -0,0 +1,1 @@','+Hello from Marina',''].join('\n');
  if(k==='oldname'||k==='old_name')return 'MyApp';
  if(k==='newname'||k==='new_name')return 'MyAppRenamed';
  if(k==='script')return 'test';
  if(k==='tag_name')return 'v1.0.0-example';
  if(k==='event')return 'COMMENT';
  if(k==='ch')return ';';
  if(k==='server')return 'dart';
  if(k==='workflow_id')return 'ci.yml';
  if((k==='a'||k==='b')&&/merge_base/.test(tn))return k==='a'?'HEAD~1':'HEAD';
  if(k==='base')return /^git_(own_)?/.test(tn)?'HEAD~1':(/^github_/.test(tn)?'master':'');
  if(k==='from')return /^git_(own_)?/.test(tn)?'HEAD~1':(/graph/.test(tn)?'Example':'');
  if(k==='to')return /^git_(own_)?/.test(tn)?'HEAD':(/graph/.test(tn)?'Example':'');
  if(k==='head'){
    if(/^git_(own_)?/.test(tn))return 'HEAD';
    if(/^github_create_pull_request$/.test(tn))return 'marina-example-branch';
    return /^github_/.test(tn)?'master':'';
  }
  if(k==='label')return 'Example checkpoint';
  if(k==='feature')return /^spec_kit_specify$/.test(tn)?'Example feature':(playgroundActiveSpecFeature()||'Example feature');
  if(k==='idea')return 'Example idea';
  if(k==='project')return /_(activate|query)_project$/.test(tn)?playgroundCurrentProject():'';
  if(k==='filekey')return 'example-file-key';
  if(k==='database')return 'data/marina-example.db';
  if(k==='resource')return /stripe/.test(tn)?'customers':(/k8s|kubernetes/.test(tn)?'pods':'example-resource');
  if(k==='pod')return 'example-pod';
  if(k==='colorscheme')return 'light';
  if(k==='reducedmotion')return 'no-preference';
  if(k==='forcedcolors')return 'none';
  if(k==='contrast')return 'no-preference';
  if(k==='media')return 'screen';
  if(k==='gist_id')return '6cad326836d38bd3a7ae';
  if(/(^|_)id$/.test(k)||k==='id'||k==='issueid'||k==='issue_id')return '1';
  return '';
}
function playgroundMissingRequired(tool,args){
  const schema=(tool&&tool.inputSchema)||{};
  const req=Array.isArray(schema.required)?schema.required:[];
  const isDir=playgroundIsDirTool(tool);
  const out=[];
  for(const key of req){
    const lk=String(key).toLowerCase();
    const isPathLike=lk==='path'||lk==='filepath'||lk==='file'||lk==='filename'||lk==='targetpath'||lk==='oldpath'||lk==='newpath'||lk==='source'||lk==='destination'||lk==='patha'||lk==='pathb'||lk==='left'||lk==='right';
    if(isDir&&isPathLike)continue;
    const val=args?args[key]:null;
    if(val==null||(typeof val==='string'&&val.trim()==='')||(Array.isArray(val)&&!val.length))out.push(key);
  }
  return out;
}
function playgroundIsDirTool(tool){
  const n=String((tool&&tool.name)||'').toLowerCase();
  const d=String((tool&&tool.description)||'').toLowerCase();
  if(/list.*dir|dir.*list|directory|tree|browse|allowed_director/.test(n))return true;
  if(/list a directory|list.*directories|directory tree|browse.*folder|list.*folders/.test(d))return true;
  return false;
}
function playgroundMissingPathKey(tool,args){
  if(playgroundIsDirTool(tool))return '';
  const tn=String((tool&&tool.name)||'').toLowerCase();
  const allowDot=/dir_diff|search_files|search_for_pattern|find_files?|find_large_files|find_empty_files|count_files_by_type|context_stats_|deps_audit_|list_dir|directory_tree/.test(tn);
  const schema=(tool&&tool.inputSchema)||{};
  const req=Array.isArray(schema.required)?schema.required:[];
  for(const key of req){
    const lk=String(key).toLowerCase();
    const isPathLike=lk==='path'||lk==='filepath'||lk==='file'||lk==='filename'||lk==='targetpath'||lk==='oldpath'||lk==='newpath'||lk==='source'||lk==='destination'||lk==='patha'||lk==='pathb'||lk==='left'||lk==='right';
    if(!isPathLike)continue;
    const val=args?args[key]:null;
    if(val==null||String(val).trim()===''||(String(val).trim()==='.'&&!allowDot))return key;
  }
  return '';
}
function playgroundPathHint(tool,args){
  const key=playgroundMissingPathKey(tool,args);
  if(!key)return '';
  const n=String((tool&&tool.name)||'').toLowerCase();
  if(/edit|replace|patch/.test(n))return 'This tool edits a file. Type {"path":"marina-example.txt","oldText":"text to find","newText":"replacement"} in Arguments (or click Example args, then edit the values). A folder path will not work.';
  if(/delete|remove/.test(n))return 'This tool deletes a file. Type {"path":"marina-example.txt"} in Arguments with the exact file to delete (or click Example args first). Check the path carefully before calling.';
  if(/move|rename|copy/.test(n))return 'This tool needs source and target file paths. Type e.g. {"path":"marina-example.txt","newPath":"marina-renamed.txt"} in Arguments (or click Example args, then edit).';
  return 'This tool needs a file path. Type one in Arguments, e.g. {"path":"README.md"} or {"path":"lib/main.dart"}. A folder path will not work for file tools — use a list_dir tool for folders.';
}
function playgroundSamePathPair(args){
  if(!args||typeof args!=='object')return '';
  const pairs=[['source','destination'],['from','to'],['path','targetPath'],['oldPath','newPath'],['pathA','pathB']];
  const norm=function(v){return String(v||'').trim().replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();};
  for(const pr of pairs){
    const a=args[pr[0]]; const b=args[pr[1]];
    if(a!=null&&b!=null&&String(a).trim()!==''&&String(b).trim()!==''&&norm(a)===norm(b))return pr[0]+'/'+pr[1];
  }
  return '';
}
function playgroundIsReadTool(tool){
  const n=String((tool&&tool.name)||'').toLowerCase();
  if(/write|edit|delete|remove|move|copy|create|update|patch|rename/.test(n))return false;
  return /(^|_)(read|inspect|stat|get|list|search|find|query|fetch|view|show|describe|status|count|check|lookup|head|tail|wait|exists|watch|hash|info)(_|$)/.test(n);
}
function playgroundIsWriteCreateTool(tool){
  const n=String((tool&&tool.name)||'').toLowerCase();
  if(/github|http|api|remote/.test(n))return false;
  return /write_file$|create_text_file$/.test(n);
}
function playgroundIsMoveCopyTool(tool){
  const n=String((tool&&tool.name)||'').toLowerCase();
  if(/^lsp_/.test(n))return false;
  return /(move|copy|rename)_file/.test(n);
}
function playgroundIsEditFileTool(tool){
  const n=String((tool&&tool.name)||'').toLowerCase();
  return /edit_file$|replace_content$|replace_lines$/.test(n);
}
function playgroundExtraExampleArgs(tool,ex){
  const n=String((tool&&tool.name)||'').toLowerCase();
  const out=Object.assign({},ex||{});
  if(n==='playwright_browser_run_code_unsafe'&&!String(out.code||'').trim()&&!String(out.filename||'').trim())out.code='async (page) => await page.title()';
  if(n==='playwright_browser_find'&&!String(out.text||'').trim()&&!String(out.regex||'').trim())out.text='Example';
  if(n==='playwright_browser_wait_for'&&out.time==null&&!String(out.text||'').trim()&&!String(out.textGone||'').trim())out.time=1;
  if(n==='playwright_browser_emulate_media'&&!String(out.colorScheme||'').trim()&&!String(out.reducedMotion||'').trim()&&!String(out.forcedColors||'').trim()&&!String(out.contrast||'').trim()&&!String(out.media||'').trim())out.colorScheme='light';
  if(n==='browser_own_wait_for'&&!String(out.selector||'').trim()&&!String(out.text||'').trim())out.selector='body';
  if(n==='lsp_inline_symbol'&&!String(out.symbol||'').trim()&&out.line==null)out.symbol='main';
  if(/^lsp_(safe_delete|move_symbol)$/.test(n)&&!String(out.symbol||'').trim()&&out.line==null)out.symbol='MyApp';
  if(/^lsp_move_symbol$/.test(n)&&!String(out.targetPath||'').trim())out.targetPath='lib/marina-example-moved.dart';
  if(n==='lsp_color_presentation'&&out.range&&out.color==null&&!String(out.hex||'').trim())out.color={red:1,green:0,blue:0,alpha:1};
  if(/^lsp_(prepare_rename|rename_preview|rename)$/.test(n)&&out.path==='lib/main.dart'&&out.line===1&&out.character===1){out.line=48;out.character=7;}
  if(n==='lsp_set_trace'){
    if(!String(out.path||'').trim()&&!String(out.server||'').trim())out.path='lib/main.dart';
    if(!/^(off|messages|verbose)$/.test(String(out.value||'').trim()))out.value='messages';
  }
  if(n==='lsp_send_configuration'&&!String(out.path||'').trim()&&!String(out.server||'').trim())out.path='lib/main.dart';
  if(/^spec_kit_(init|constitution|specify|plan|tasks|checklist|bugfix|assess)$/.test(n)&&out.dryRun===undefined)out.dryRun=true;
  if(/^spec_kit_(plan|tasks|analyze|clarify|checklist|implement|task_update)$/.test(n)&&!String(out.feature||'').trim()){const af=playgroundActiveSpecFeature();if(af)out.feature=af;}
  if(n==='spec_kit_templates'&&(!String(out.name||'').trim()||out.name==='Example'))out.name='spec';
  if(n==='spec_kit_checklist'&&(!String(out.name||'').trim()||out.name==='Example'))out.name='quality';
  if(/(^|_)(activate|query)_project$/.test(n)&&!String(out.project||'').trim())out.project=playgroundCurrentProject();
  if(n==='http_client_batch'&&(!Array.isArray(out.requests)||!out.requests.length))out.requests=[{url:'https://example.com',method:'GET'}];
  if(n==='playwright_browser_fill_form'&&(!Array.isArray(out.fields)||!out.fields.length))out.fields=[{target:'body',name:'Example field',type:'textbox',value:'Hello from Marina'}];
  if(n==='filesystem_find_file'&&!String(out.pattern||'').trim())out.pattern='*.md';
  if(n==='filesystem_search_files'&&!String(out.query||'').trim()&&!String(out.pattern||'').trim())out.query='the';
  if(n==='semantic_search_symbols'&&!String(out.query||'').trim())out.query='main';
  if(/^(code_tools|marina|marina_ide|workspace)_get_symbols_overview$/.test(n)&&!String(out.path||'').trim())out.path='lib/main.dart';
  if(/^(code_tools|marina|marina_ide)_(find_declaration|find_referencing_symbols)$/.test(n)){
    if(!String(out.name||'').trim())out.name='main';
    if(!String(out.path||'').trim())out.path='.';
  }
  if(/^flutter_(analyze|dart_analyze|dart_format_check|dart_format|dart_fix)$/.test(n)&&!String(out.path||'').trim())out.path='lib/main.dart';
  if(n==='lsp_diagnostics_summary'&&!String(out.path||'').trim()&&!String(out.pattern||'').trim())out.path='lib/main.dart';
  if(/^(filesystem_edit_file|filesystem_replace_content|marina_edit_file|marina_replace_content)$/.test(n)){
    if(!(Array.isArray(out.edits)&&out.edits.length)&&!String(out.oldText||'').trim()){out.oldText='Hello from Marina';out.newText='Hello, I am learning Marina!';}
  }
  if(/^(filesystem|marina)_replace_in_files$/.test(n)){
    if(!String(out.path||'').trim())out.path='marina-example.txt';
    if(!String(out.pattern||'').trim())out.pattern='marina-example.txt';
    if(out.dryRun===undefined)out.dryRun=true;
  }
  if(playgroundIsMoveCopyTool(tool)){
    const propsMC=((tool&&tool.inputSchema)||{}).properties||{};
    if(!String(out.source||out.from||'').trim()){
      if(propsMC.source!==undefined)out.source='marina-example.txt';
      else if(propsMC.from!==undefined)out.from='marina-example.txt';
    }
    if(!String(out.destination||out.to||'').trim()){
      if(propsMC.destination!==undefined)out.destination='marina-renamed.txt';
      else if(propsMC.to!==undefined)out.to='marina-renamed.txt';
    }
  }
  if(n==='git_own_reset'&&!(Array.isArray(out.files)&&out.files.length)&&!String(out.path||'').trim())out.files=['marina-example.txt'];
  if(n==='git_own_create_branch'&&(!String(out.branch||'').trim()||out.branch==='main'))out.branch='marina-example-branch';
  if(n==='git_own_branch_delete'&&!String(out.name||'').trim())out.name='marina-example-branch';
  if(n==='git_own_tag_create'){
    if(!String(out.name||'').trim())out.name='marina-example-tag';
    if(!String(out.ref||'').trim())out.ref='HEAD';
    if(!String(out.message||'').trim())out.message='Example tag from Marina';
  }
  if(/^(semantic|marina)_(edit_symbol|replace_symbol_body|insert_before_symbol|insert_after_symbol|safe_delete_symbol)$/.test(n)||n==='marina_ide_safe_delete'){
    if(!String(out.name||'').trim()||out.name==='main')out.name='MyApp';
    if(!String(out.path||'').trim())out.path='lib/main.dart';
    if(out.line==null)out.line=48;
    if(out.dryRun===undefined)out.dryRun=true;
    if(/(edit_symbol|replace_symbol_body|insert_before_symbol|insert_after_symbol)$/.test(n)&&!String(out.text||out.body||out.content||'').trim())out.text='// Example preview from Marina';
    if(/(edit_symbol)$/.test(n)&&!String(out.action||'').trim())out.action='replace';
  }
  if(/^(code_tools|marina|marina_ide)_rename_symbol$/.test(n)&&out.dryRun===undefined)out.dryRun=true;
  if(n==='sqlite_own_exec'&&out.confirm===false)out.confirm=true;
  if(n==='spec_kit_task_update'&&!String(out.taskId||'').trim()&&!(Array.isArray(out.taskIds)&&out.taskIds.length))out.taskId='T001';
  if(n==='redis_own_del'&&!(Array.isArray(out.keys)&&out.keys.length)&&!String(out.key||'').trim())out.key='example-key';
  if(/^(workspace|marina)_remove_project$/.test(n)&&!String(out.project||'').trim())out.project=playgroundCurrentProject();
  if(/^posthog_own_/.test(n)&&!String(out.projectId||'').trim())out.projectId='12345';
  if(/^sentry_own_/.test(n)&&!String(out.org||'').trim())out.org='my-org';
  if(n==='db_query_query'&&!String(out.sql||'').trim()&&!String(out.query||'').trim())out.query='SELECT 1 AS ok';
  if(n==='marina_find_file'&&!String(out.pattern||'').trim())out.pattern='*.md';
  if(n==='playwright_browser_drop'&&!(Array.isArray(out.paths)&&out.paths.length)&&!out.data)out.paths=['marina-example.txt'];
  if(n==='playwright_browser_file_upload'&&!(Array.isArray(out.paths)&&out.paths.length))out.paths=['marina-example.txt'];
  if(n==='git_own_stash_save'&&!String(out.message||'').trim())out.message='Example stash from Marina';
  if(n==='git_own_fetch'&&!String(out.remote||'').trim())out.remote='origin';
  if(n==='workflow_checkpoint_save'){
    if(!String(out.label||'').trim())out.label='Example checkpoint';
    if(!String(out.note||'').trim())out.note='Example checkpoint from Marina playground';
  }
  if(n==='skills_context'&&!String(out.name||'').trim()&&!(Array.isArray(out.names)&&out.names.length)&&!String(out.query||'').trim())out.name='marina-api-design';
  if(n==='skills_get'&&!String(out.name||'').trim())out.name='marina-api-design';
  return out;
}
function playgroundMissingCustom(tool,args){
  const n=String((tool&&tool.name)||'').toLowerCase();
  const a=args||{};
  if(n==='playwright_browser_drop'&&!(Array.isArray(a.paths)&&a.paths.length)&&!a.data)return 'Drag-and-drop needs files or data. Add paths:["marina-example.txt"] (or data:{...}) and a target selector from the page snapshot.';
  if(n==='playwright_browser_find'&&!String(a.text||'').trim()&&!String(a.regex||'').trim())return 'Type text or a regex pattern to find on the open page, for example {"text":"Example"}.';
  if(n==='playwright_browser_wait_for'&&a.time==null&&!String(a.text||'').trim()&&!String(a.textGone||'').trim())return 'wait_for needs time in seconds, text, or textGone. Example: {"time":1} waits one second.';
  if(n==='playwright_browser_run_code_unsafe'&&!String(a.code||'').trim()&&!String(a.filename||'').trim())return 'run_code_unsafe needs a code function or filename. Example: {"code":"async (page) => await page.title()"}.';
  if(n==='playwright_browser_emulate_media'&&!String(a.colorScheme||'').trim()&&!String(a.reducedMotion||'').trim()&&!String(a.forcedColors||'').trim()&&!String(a.contrast||'').trim()&&!String(a.media||'').trim())return 'Choose at least one media feature to emulate, for example {"colorScheme":"light"} or click Example args.';
  if(n==='browser_own_wait_for'&&!String(a.selector||'').trim()&&!String(a.text||'').trim())return 'wait_for needs a selector or text to wait for, for example {"selector":"body"} (already present) or {"text":"Example"}.';
  if(n==='browser_own_select_option'&&a.value==null&&a.label==null&&a.index==null)return 'select_option needs value, label or index from the dropdown. Open a page with a <select> element and pass its selector too.';
  if(n==='github_get_pull_request_status'&&a.pull_number==null&&!String(a.ref||'').trim())return 'This GitHub tool needs either pull_number (for example 1) or ref (a branch or commit SHA). Add one to Arguments.';
  if(n==='github_get_workflow_run'&&Number(a.run_id||0)<=1)return 'Replace run_id with a real GitHub Actions run id. Run github_list_workflow_runs for the repository first, then use an id from that list.';
  if(/^lsp_(completion|code_action|code_lens|inlay_hint|workspace_symbol)_resolve$/.test(n)){
    const keyMap={lsp_completion_resolve:'item',lsp_code_action_resolve:'action',lsp_code_lens_resolve:'lens',lsp_inlay_hint_resolve:'hint',lsp_workspace_symbol_resolve:'item'};
    const key=keyMap[n]; const v=a[key];
    if(!v||typeof v!=='object'||!Object.keys(v).length){
      const first=n.indexOf('completion')>=0?'lsp_completion':n.indexOf('code_action')>=0?'lsp_code_actions':n.indexOf('code_lens')>=0?'lsp_code_lens':n.indexOf('inlay_hint')>=0?'lsp_inlay_hints':'lsp_workspace_symbols';
      return 'This LSP resolve tool finishes an item returned by another LSP call. Run '+first+' first, then paste its returned '+key+' object into Arguments.';
    }
  }
  if(n==='lsp_inline_symbol'&&a.line==null&&!String(a.symbol||'').trim())return 'Give a 1-based line and character, or a symbol name. Example: {"path":"lib/main.dart","symbol":"main"}.';
  if(n==='lsp_workspace_edit_apply'&&(!a.edit||typeof a.edit!=='object'||!Object.keys(a.edit).length))return 'This tool needs an LSP WorkspaceEdit JSON object, for example {"edit":{"changes":{"lib/main.dart":[{"range":{"start":{"line":1,"character":1},"end":{"line":1,"character":1}},"newText":"..."}]}}}. An empty edit does nothing.';
  if(n==='lsp_color_presentation'&&a.color==null&&!String(a.hex||'').trim())return 'Add a color object {red,green,blue,alpha} or hex "#ff0000" alongside the range.';
  if(n==='spec_kit_task_update'&&!String(a.taskId||'').trim()&&!(Array.isArray(a.taskIds)&&a.taskIds.length))return 'Include taskId (for example "T001") or taskIds plus status. Open Spec Kit to see real task ids, or read tasks.md.';
  if(n==='spec_kit_clarify'&&!(Array.isArray(a.questions)&&a.questions.length)&&!(Array.isArray(a.answers)&&a.answers.length)&&!(Array.isArray(a.clarifications)&&a.clarifications.length)&&!String(a.note||'').trim())return 'Clarify records questions or answers. Add questions:["What should we clarify?"], answers:[{question:"...",answer:"..."}] or note:"..." (or use the Spec Kit page).';
  if(/^(memory_rename_memory|marina_rename_memory)$/.test(n)&&!String(a.id||'').trim()&&!String(a.old_title||'').trim()&&!String(a.title||'').trim())return 'To rename a memory note, pass id (from memory_list) plus title, or old_title plus title/new_title. Example: {"id":"mem_...","title":"New title"}.';
  if(n==='workflow_checkpoint_restore'&&!String(a.id||'').trim()&&!String(a.label||'').trim())return 'Choose a checkpoint first: run workflow_checkpoint_list, then pass its id (or label) here. Set applyPlans:false to inspect without restoring plan progress.';
  return '';
}
function playgroundPreflightGuidance(tool,args){
  const n=String((tool&&tool.name)||'').toLowerCase();
  const a=args||{};
  if(n==='http_client_login'&&/(^|\/\/)(www\.)?example\.com(\/|$)/i.test(String(a.url||'')))return 'http_client_login signs in to your API and saves a token from the JSON response. https://example.com is only a documentation page and has no login endpoint. Replace url with your real login endpoint and add body JSON, for example {"url":"http://localhost:3000/api/login","body":"{\\"username\\":\\"demo\\",\\"password\\":\\"demo\\"}"}.';
  if(n==='playwright_browser_fill_form'&&Array.isArray(a.fields)&&a.fields.some(function(f){return f&&f.name==='Example field'&&f.target==='body';}))return 'fill_form needs real form fields from the open page. Open a page with a form, run playwright_browser_snapshot to see targets, then replace the fields list with {target, name, type, value} entries from that snapshot. On example.com there are no form fields.';
  if((n==='playwright_browser_type'||n==='playwright_browser_select_option'||n==='browser_own_type'||n==='browser_own_select_option')&&String(a.target||a.selector||'')==='body')return 'The example target "body" is the page body, not a text input or dropdown. Open a page with a form field, run the page snapshot tool to get its target/selector, then replace body with that real element reference.';
  if(/^(workspace|marina)_remove_project$/.test(n)&&String(a.project||'')===playgroundCurrentProject())return 'This example uses the active project, which Marina refuses to remove. Replace project with a registered non-active project name (list them with workspace_list_queryable_projects). Removing unregisters the project and deletes only its .specify planning folder (features, bugfix dossiers, idea assessments); other project files are never deleted.';
  if(n==='git_own_commit'&&String(a.message||'').trim()==='Example commit from Marina')return 'Replace the example commit message with a short summary of your real changes before calling. Nothing has been committed.';
  if(n==='git_own_branch_delete'&&String(a.name||'').trim()==='marina-example-branch')return 'Replace the placeholder branch name with a real local branch from git_own_branch_list before calling. Deleting a branch is destructive; nothing has been deleted.';
  if(n==='db_query_run_prisma_migrate_reset'&&a.confirm!==true)return 'This is a destructive database reset tool, so the example keeps confirm:false for safety. Set confirm:true only if you really intend to drop and recreate the database, and edit Arguments yourself.';
  return '';
}
function playgroundFriendlyError(tool,text,args){
  const n=String((tool&&tool.name)||'').toLowerCase();
  const raw=String(text||'').trim();
  const cut=raw.slice(0,260);
  if(/FIGMA_ACCESS_TOKEN is not configured/i.test(raw))return 'Setup needed for Figma: add FIGMA_ACCESS_TOKEN under Environment requirements (Secrets) or in the figma adapter config, then try again.';
  if(/STRIPE_SECRET_KEY is not configured/i.test(raw))return 'Setup needed for Stripe: add STRIPE_SECRET_KEY under Environment requirements (Secrets) or in the stripe adapter config, then try again.';
  if(/SENTRY_AUTH_TOKEN is not configured/i.test(raw))return 'Setup needed for Sentry: add SENTRY_AUTH_TOKEN under Environment requirements (Secrets) or in the sentry adapter config, then try again.';
  if(/SENTRY_ORG or org is required/i.test(raw))return 'Sentry needs an organization slug. Add org:"my-org" to Arguments or set SENTRY_ORG in Secrets (and SENTRY_AUTH_TOKEN).';
  if(/POSTHOG_PROJECT_ID or projectId is required/i.test(raw))return 'PostHog needs a numeric project id. Add projectId:"12345" (your PostHog project id) or set POSTHOG_PROJECT_ID, and set POSTHOG_API_KEY in Secrets.';
  if(/only read-only HogQL queries/i.test(raw))return 'PostHog queries must be read-only HogQL starting with SELECT, WITH or EXPLAIN. Example: {"query":"SELECT 1"}.';
  if(/redis connection failed|ECONNREFUSED 127\.0\.0\.1:6379/i.test(raw))return 'Redis is not running at 127.0.0.1:6379. Start Redis (for example docker compose up -d redis) or configure adapters.redis-own.url, then try the tool again.';
  if(/Redis writes are disabled/i.test(raw))return 'Redis write tools are currently disabled for safety. Set adapters.redis-own.allowWrite=true in marina.config.json if you really want Marina to write to Redis.';
  if(/no SQLite database specified|database path must end with|SQLite database not found/i.test(raw))return 'SQLite tools need a database file ending in .db, .sqlite or .sqlite3. Pass database:"data/app.db" in Arguments or set adapters.sqlite-own.database in marina.config.json.';
  if(/current-context is not set|Unable to connect to the server: dial tcp|kubectl.*not found|Kubernetes cluster/i.test(raw))return 'No Kubernetes cluster is connected (kubectl context is not set or the API server is unreachable). Configure kubeconfig or leave the k8s adapter off.';
  if(/unsupported fast-anything command/i.test(raw))return 'fast_anything_run accepts a supported built-in own-engine subcommand such as doctor, inspect, scan, plan, resources, leaks, size, report, status, help or version. Change the command value; no external CLI is needed.';
  if(/Flutter write commands are disabled/i.test(raw))return 'This Flutter tool changes files or packages and write access is off. Set adapters.flutter.allowWrite=true in marina.config.json only if you want Marina to make Flutter changes.';
  if(/writes? (are|is) disabled|allowWrite=true/i.test(raw))return raw+' — this write tool is off for safety. Set the matching adapter allowWrite=true in marina.config.json only if you want Marina to make changes.';
  if(/Confirmation required by Marina policy/i.test(raw))return '';
  if(/does not support/i.test(raw)){
    const m=raw.match(/LSP server\s+([^\s]+)\s+does not support/i);
    return 'The '+(m?m[1]:'active')+' language server does not offer this feature. Other tools such as lsp_diagnostics, lsp_hover, lsp_definition and lsp_document_symbols may still work. ('+cut+')';
  }
  if(/symbol is not a type\/class\/interface/i.test(raw))return raw+' — choose a class/interface name for type_hierarchy (for example "MyApp"), not a function name.';
  if(/health check failed: fetch failed/i.test(raw))return 'Backend health check failed: nothing responded at the configured health URL. Start the backend or pass url:"http://127.0.0.1:<port>/api/health" (and check the port).';
  if(/Drop target did not accept the drop|dragover handler did not call preventDefault/i.test(raw))return 'Nothing on the page accepted the dropped files. Open a page with a drag-and-drop area, take a snapshot to get its target, and pass that target instead of body.';
  if(/value must be off, messages or verbose/i.test(raw))return 'Use value:"off", "messages" or "verbose" and pass path:"lib/main.dart" or server:"dart".';
  if(/^path is required$/i.test(raw))return 'Add path:"lib/main.dart" (or another real file path inside the project) or a server id, then try again.';
  if(/branch.*not found|not found.*branch/i.test(raw))return raw+' — run git_own_branch_list (or github_list_branches) to see real branch names and replace branch/name.';
  if(/Following migrations have not yet been applied/i.test(raw))return raw+' — migration status was read; pending migrations are normal. Run db_query_run_prisma_migrate_deploy when you intend to apply them.';
  if(/unknown method textDocument\//i.test(raw))return 'The active language server does not implement this method. Other LSP tools such as lsp_diagnostics, lsp_hover and lsp_definition may still work. ('+cut+')';
  if(/inline_symbol (requires|could not|supports|cannot)/i.test(raw))return raw+' — inline_symbol preview works only for a simple single-line declaration in a file with later references. Try lsp_document_symbols to pick a declaration, or use lsp_rename_preview instead.';
  if(/symbol name must be an identifier|name must be an identifier/i.test(raw))return 'This tool needs a symbol name such as "main" (letters, numbers, underscore or $). Fill the name field in Arguments.';
  if(/Only read-only SQL is allowed/i.test(raw))return 'This database tool only accepts read-only SQL (SELECT, WITH, SHOW, EXPLAIN, DESCRIBE or VALUES). Use a query like SELECT 1 AS ok.';
  if(/Request #\d+ not found/i.test(raw))return 'There is no network request with that index on the current page. Open a page with playwright_browser_navigate, call playwright_browser_network_requests to list indexes, then use one from that list.';
  if(/Specify at least one media feature to emulate/i.test(raw))return 'Choose at least one media feature to emulate, for example {"colorScheme":"light"}, or click Example args.';
  if(/selector or text is required/i.test(raw))return 'wait_for needs a selector or text, for example {"selector":"body"} or {"text":"Example"}.';
  if(/GitHub request failed: timeout/i.test(raw))return 'The GitHub request timed out. Check your connection and try again, or use a smaller real gist/repository id instead of placeholder 1.';
  if(/character\/column must be a 1-based integer|line must be a 1-based integer/i.test(raw))return 'Positions are 1-based: use line 1 and character 1 for the first character (0 is not valid).';
  if(/range \{start:\{line,character\}, end:\{line,character\}\} is required/i.test(raw))return 'This LSP tool needs a 1-based range: {"start":{"line":1,"character":1},"end":{"line":1,"character":1}}.';
  if(/provide line\/character or symbol name/i.test(raw))return 'Give a 1-based line and character, or a symbol name such as {"symbol":"main"}.';
  if(/provide questions, answers, clarifications or note/i.test(raw))return 'Clarify needs questions, answers, clarifications or note text. Add one of those fields, or use the Spec Kit page buttons.';
  if(/provide one of value, label or index/i.test(raw))return 'Choose one of value, label or index for the dropdown option (and use a real <select> selector).';
  if(/At least one of "paths" or "data" must be provided/i.test(raw))return 'Drag-and-drop needs files: add paths:["marina-example.txt"] or data:{...} plus a target.';
  if(/related modal state present/i.test(raw))return 'This action only works while a page dialog (alert/confirm/prompt) or file chooser is open. Trigger that on the page first, then call this tool.';
  if(/Cannot take screenshot with 0 width/i.test(raw))return 'The page has zero width. Open a page with playwright_browser_navigate or set a real viewport first (for example browser_resize width 1280 height 720), then retry the screenshot.';
  if(/Element is not an <input>|Element is not a <select>|not a <select> element|role allowing|waiting for locator\('body'\)/i.test(raw))return 'That target is not a text input or dropdown on the open page. Open a page with the right form field, run the snapshot tool to get its target/select ref, then retry.';
  if(/EISDIR: illegal operation on a directory/i.test(raw))return 'That path is a folder, not a file. Use a file path such as README.md, or use filesystem_list_directory to browse the folder.';
  if(/tag not found/i.test(raw))return raw.replace(/^tag not found:\s*/i,'No Git tag named ')+' was found. Run git_own_tags to see existing tags, or pick one from that list.';
  if(/project memory not found/i.test(raw))return raw+' — run memory_project_list to see project memory files, or memory_project_write to create one.';
  if(/memory not found/i.test(raw))return raw+' — run memory_list to see saved note ids, or memory_save to create one.';
  if(/plan not found/i.test(raw))return raw+' — run workflow_plan_list to see existing plan ids, or workflow_plan_create to make one.';
  if(/checkpoint not found/i.test(raw))return raw+' — run workflow_checkpoint_list to see saved checkpoints.';
  if(/finding not found/i.test(raw))return 'No matching bug-hunter finding. Run bug_hunter_scan first and pass its findingId, or pass a path and line.';
  if(/symbol not found|type not found/i.test(raw))return raw+' — use semantic_search_symbols or lsp_find_symbol first to find a real symbol name, then retry.';
  if(/inline_symbol could not find/i.test(raw))return raw+' — choose a symbol that is a simple single-line const/let/var declaration, or use semantic_symbol_context/lsp_inline_symbol preview with a real position.';
  if(/GitHub API HTTP 403/i.test(raw))return 'GitHub refused access (403). For notifications or private data, add GITHUB_PERSONAL_ACCESS_TOKEN with the right scopes in Secrets; public read tools work without a token.';
  if(/GitHub API HTTP 404/i.test(raw))return 'GitHub returned 404 (not found) for '+n+'. Check owner, repo, branch and ids; octocat/hello-world uses branch "master" and has no releases or workflow run id 1.';
  if(/no token field found in response/i.test(raw))return 'The login response did not include a token field. Check url and body, and optionally set tokenField (default "token") or altFields to the JSON field containing the token.';
  if(/ENOTFOUND|EAI_AGAIN|fetch failed|ETIMEDOUT/i.test(raw))return 'Network request failed (host unreachable or offline). Check the URL and internet/proxy connection, then retry.';
  if(/Timeout \d+ms exceeded|TimeoutError/i.test(raw))return 'The page action timed out. Check that the page is open, the text/selector exists, and wait_for text matches what is visible (use time:1 to wait one second).';
  if(/No open pages|Target page, context or browser has been closed|browser has been closed/i.test(raw))return 'No browser page is open. Run playwright_browser_navigate (or browser_own_launch) with a URL first, then retry this browser tool.';
  if(/invalid option/i.test(raw))return 'One of the argument values is not allowed for this tool. Check the tool description for valid choices. ('+cut+')';
  if(/^(unknown|not a registered) project|project not found/i.test(raw))return raw+' — run workspace_list_queryable_projects to see registered projects, or add/open the folder first.';
  const cfgMatch=raw.match(/^([A-Z][A-Z0-9_]{2,}) is not configured/);
  if(cfgMatch)return 'Setup needed: set '+cfgMatch[1]+' under Environment requirements (Secrets) or in the matching adapter config, then try again.';
  return '';
}
async function fillExample(){
  const t=TOOLS.find(x=>x.name===$('#toolSel').value);if(!t)return;
  const mySeq=++PLAYGROUND_SEQ;
  const s=t.inputSchema||{};const props=s.properties||{};const req=Array.isArray(s.required)?s.required:[];let ex={};
  for(const k of req){if(props[k])ex[k]=exampleValue(props[k],k,t.name);}
  if(/^spec_kit_/.test(t.name)&&!playgroundActiveSpecFeature()){
    try{const sk=await j('/api/spec-kit/status');if(sk&&sk.ok)ECO_STATE.specKit=sk;}catch(_){/* keep sync example */}
  }
  if(mySeq!==PLAYGROUND_SEQ)return;
  if(!$('#toolSel')||$('#toolSel').value!==t.name)return;
  ex=playgroundExtraExampleArgs(t,ex);
  if($('#confirmBtn'))$('#confirmBtn').classList.add('hidden');
  if($('#callBtn'))$('#callBtn').disabled=false;
  LAST_CALL=null;
  if($('#callOut'))$('#callOut').textContent='';
  $('#argsBox').value=JSON.stringify(ex,null,2);
  toast('Example arguments generated','ok');
}
function resetPlaygroundForTool(){
  PLAYGROUND_SEQ++;
  showHint();
  if($('#argsBox'))$('#argsBox').value='{}';
  if($('#callOut'))$('#callOut').textContent='';
  if($('#confirmBtn'))$('#confirmBtn').classList.add('hidden');
  if($('#callBtn'))$('#callBtn').disabled=false;
  LAST_CALL=null;
}
async function loadAudit(){
  const d=await j('/api/audit?limit=100');AUDIT=d.entries||[];renderAudit();
}
function renderAudit(){
  const q=($('#auditFilter')&&$('#auditFilter').value||'').toLowerCase();
  const st=$('#auditStatus')?$('#auditStatus').value:'';
  const rows=(AUDIT||[]).filter(e=>{if(st&&String(e.status||'')!==st)return false;if(!q)return true;return JSON.stringify(e).toLowerCase().includes(q);});
  const AUDIT_LABELS={ok:'ok',error:'Error',unknown_tool:'Unknown tool',confirm_required:'Confirmation needed',denied_by_policy:'Denied by policy',disabled_by_mode:'Disabled by mode',disabled_by_config:'Disabled by config'};
  $('#audit').innerHTML=rows.map(function(e){
    const st=String(e.status||'');
    const label=AUDIT_LABELS[st]||st;
    const cls=st==='ok'?'ok':(st==='error'||st.indexOf('denied')>=0?'bad':'warn');
    const title=e.error?(' title="'+esc('Error: '+String(e.error))+'"'):'';
    const errTxt=e.error?(' <span style="color:var(--bad)">Error: '+esc(String(e.error).slice(0,120))+'</span>'):'';
    return '<tr><td class="muted nowrap">'+esc((e.ts||'').slice(11,19))+'</td><td>'+esc(e.adapter||'')+'</td><td class="mono">'+esc(e.tool||'')+'</td><td><span class="badge '+cls+'"'+title+'>'+esc(label)+'</span></td><td>'+esc(e.durationMs==null?'':e.durationMs)+'</td><td class="muted">'+esc(JSON.stringify(e.args||{}).slice(0,80))+errTxt+'</td></tr>';
  }).join('')||'<tr><td colspan="6" class="muted">No calls match this filter.</td></tr>';
}
const RES_STATE={list:[],prompts:[],scope:'own',total:0,allTotal:0,ownTotal:0,hidden:0,adapters:[],page:1,size:25};
function renderResources(){
  const q=(($('#resSearch')&&$('#resSearch').value)||'').trim().toLowerCase();
  const adapter=$('#resAdapterFilter')?$('#resAdapterFilter').value:'';
  const list=(RES_STATE.list||[]).filter(function(x){if(adapter&&x.adapter!==adapter)return false;if(!q)return true;return (String(x.uri||'')+' '+String(x.name||'')+' '+String(x.adapter||'')+' '+String(x.description||'')).toLowerCase().indexOf(q)>=0;});
  const size=RES_STATE.size;const pages=Math.max(1,Math.ceil(list.length/size));
  if(RES_STATE.page>pages)RES_STATE.page=pages;if(RES_STATE.page<1)RES_STATE.page=1;
  const start=(RES_STATE.page-1)*size;const pageList=list.slice(start,start+size);
  const badge=$('#resCount');if(badge)badge.textContent=RES_STATE.scope==='own'?(RES_STATE.total+' own resources'+(RES_STATE.hidden?' ('+RES_STATE.hidden+' external hidden)':'')):(RES_STATE.total+' resources ('+RES_STATE.ownTotal+' own, '+Math.max(0,RES_STATE.total-RES_STATE.ownTotal)+' external)');
  $('#resTable').innerHTML=pageList.map(function(x){return '<tr><td><span class="muted mono res-uri" title="'+esc(x.uri)+'">'+esc(x.uri)+'</span></td><td><div class="res-name">'+esc(x.name||'')+'</div><div class="muted small">'+esc(x.adapter||'')+(x.own?' · own':' · external')+'</div></td><td class="muted">'+esc(x.mimeType||'')+'</td><td><button data-act="res-read" data-uri="'+esc(x.uri)+'">Read</button></td></tr>';}).join('')||'<tr><td colspan="4" class="muted">'+(RES_STATE.list.length?'No resources match this filter.':'No own resources exposed')+'</td></tr>';
  const pager=$('#resPager');
  if(pager){
    const from=list.length?start+1:0;const to=Math.min(list.length,start+pageList.length);
    pager.innerHTML='<span>Showing '+from+'&ndash;'+to+' of '+list.length+' (page '+RES_STATE.page+' / '+pages+')</span>'
      +'<span class="row"><button type="button" class="btn-xs" data-act="res-page" data-page="'+(RES_STATE.page-1)+'"'+(RES_STATE.page<=1?' disabled':'')+'>Prev</button><button type="button" class="btn-xs" data-act="res-page" data-page="'+(RES_STATE.page+1)+'"'+(RES_STATE.page>=pages?' disabled':'')+'>Next</button></span>';
  }
}
function renderPrompts(){
  const q=(($('#prSearch')&&$('#prSearch').value)||'').trim().toLowerCase();
  const adapter=$('#prAdapterFilter')?$('#prAdapterFilter').value:'';
  const all=RES_STATE.prompts||[];
  const list=all.filter(function(x){if(adapter&&x.adapter!==adapter)return false;if(!q)return true;return (String(x.name||'')+' '+String(x.adapter||'')+' '+String(x.description||'')).toLowerCase().indexOf(q)>=0;});
  const scope=RES_STATE.scope;
  const filtered=!!(q||adapter);
  const badge=$('#prCount');if(badge)badge.textContent=filtered?(list.length+' of '+all.length+(scope==='own'?' own prompts':' prompts')):(scope==='own'?all.length+' own prompts':all.length+' prompts (including external)');
  const fc=$('#prFilterCount');if(fc)fc.textContent=filtered?('showing '+list.length+' / '+all.length):'';
  $('#prTable').innerHTML=list.map(function(x){return '<tr><td><b>'+esc(x.name)+'</b><div class="muted small">'+esc(x.adapter||'')+(x.own?' · own':' · external')+'</div></td><td class="muted">'+esc(x.description||'')+'</td><td><button data-act="pr-get" data-name="'+esc(x.name)+'">Get prompt</button></td></tr>';}).join('')||'<tr><td colspan="3" class="muted">'+(all.length?'No prompts match this filter.':'No prompts exposed')+'</td></tr>';
}
async function loadResourcesPrompts(){
  try{
    const scope=RES_STATE.scope;
    const r=await j('/api/resources?scope='+encodeURIComponent(scope));
    RES_STATE.list=r.resources||[];
    RES_STATE.total=r.total!=null?Number(r.total):RES_STATE.list.length;
    RES_STATE.allTotal=r.allTotal!=null?Number(r.allTotal):RES_STATE.total;
    RES_STATE.ownTotal=r.ownTotal!=null?Number(r.ownTotal):RES_STATE.total;
    RES_STATE.hidden=r.hidden!=null?Number(r.hidden):Math.max(0,RES_STATE.allTotal-RES_STATE.ownTotal);
    RES_STATE.adapters=(r.adapters||[]).filter(function(a){return scope==='all'||(scope==='own')===!!a.own;});
    const sel=$('#resAdapterFilter');
    if(sel){const cur=sel.value;sel.innerHTML='<option value="">all adapters</option>'+RES_STATE.adapters.map(function(a){return '<option value="'+esc(a.adapter)+'">'+esc(a.adapter)+' ('+esc(String(a.count==null?0:a.count))+')</option>';}).join('');sel.value=RES_STATE.adapters.some(function(a){return a.adapter===cur;})?cur:'';}
    renderResources();
    const pr=await j('/api/prompts?scope='+encodeURIComponent(scope));
    RES_STATE.prompts=pr.prompts||[];
    const psel=$('#prAdapterFilter');
    if(psel){const pcur=psel.value;const pcounts={};for(const p of RES_STATE.prompts){const a=p.adapter||'unknown';pcounts[a]=(pcounts[a]||0)+1;}
      const pnames=Object.keys(pcounts).sort(function(a,b){return a.localeCompare(b);});
      psel.innerHTML='<option value="">all adapters</option>'+pnames.map(function(a){return '<option value="'+esc(a)+'">'+esc(a)+' ('+esc(String(pcounts[a]))+')</option>';}).join('');
      psel.value=pnames.includes(pcur)?pcur:'';
    }
    renderPrompts();
  }catch(e){$('#resCount').textContent='error';$('#resTable').innerHTML='<tr><td colspan="4" class="muted">Resources load failed: '+esc(e.message)+'</td></tr>';}
}
async function loadPolicy(){try{const d=await j('/api/policy');$('#policyBox').value=JSON.stringify(d.policy||{},null,2);}catch(e){$('#policyMsg').textContent='Load failed: '+e.message;}}
function envFormat(name){
  const n=String(name||'').toUpperCase();
  if(n==='POSTGRES_MCP_URL'||n==='DATABASE_URL'||n==='POSTGRES_URL')return {format:'PostgreSQL connection URL',example:'postgresql://user:password@127.0.0.1:5432/database'};
  if(n==='GITHUB_PERSONAL_ACCESS_TOKEN')return {format:'GitHub personal access token (single line)',example:'ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='CONTEXT7_API_KEY')return {format:'Context7 API key (single line)',example:'ctx7_xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='FLUTTER_ROOT')return {format:'Absolute path to the Flutter SDK folder',example:'C:\\src\\flutter (Windows) or /opt/flutter (macOS/Linux)'};
  if(n==='DOCKER_HOST')return {format:'Docker daemon endpoint URL',example:'tcp://127.0.0.1:2375 or npipe:////./pipe/docker_engine (Windows) or unix:///var/run/docker.sock'};
  if(n==='CATALYST_OAUTH'||n==='CATALYST_TOKEN')return {format:'OAuth access token string (single line)',example:'ya29.xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='FIGMA_ACCESS_TOKEN')return {format:'Figma personal access token (single line)',example:'figd_xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='STRIPE_SECRET_KEY')return {format:'Stripe secret API key (sk_...)',example:'sk_live_xxxxxxxx'};
  if(n==='SENTRY_AUTH_TOKEN')return {format:'Sentry auth token (internal integration or user token)',example:'sntrys_xxxxxxxxxxxxxxxxxxxx'};
  if(n==='SENTRY_ORG'||n==='SENTRY_PROJECT')return {format:'Sentry organization/project slug',example:'my-org or my-project'};
  if(n==='POSTHOG_API_KEY')return {format:'PostHog personal API key (phx_...)',example:'phx_xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='POSTHOG_PROJECT_ID')return {format:'PostHog numeric project id',example:'12345'};
  if(n==='POSTHOG_HOST')return {format:'PostHog base URL',example:'https://us.posthog.com or https://eu.posthog.com'};
  if(n==='BRAVE_API_KEY')return {format:'Brave Search API subscription token',example:'BSAxxxxxxxxxxxxxxxxxxxx'};
  if(n==='EXA_API_KEY'||n==='TAVILY_API_KEY'||n==='FIRECRAWL_API_KEY')return {format:'Provider API key (single line)',example:'xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='GITLAB_PERSONAL_ACCESS_TOKEN')return {format:'GitLab personal/project access token',example:'glpat-xxxxxxxxxxxxxxxxxxxx'};
  if(n==='SUPABASE_ACCESS_TOKEN')return {format:'Supabase personal access token (sbp_...)',example:'sbp_xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='MDB_MCP_CONNECTION_STRING')return {format:'MongoDB connection string',example:'mongodb://user:pass@127.0.0.1:27017/db'};
  if(n==='CLOUDFLARE_API_TOKEN')return {format:'Cloudflare API token (single line)',example:'cf_xxxxxxxxxxxxxxxxxxxxxxxx'};
  if(n==='CLOUDFLARE_ACCOUNT_ID')return {format:'Cloudflare account id (32 hex chars)',example:'0123456789abcdef0123456789abcdef'};
  if(n==='VERCEL_TOKEN'||n==='RAILWAY_API_TOKEN'||n==='NOTION_TOKEN'||n==='SLACK_BOT_TOKEN')return {format:'Service API token (single line)',example:'xoxb-xxxxxxxxxxxxxxxx'};
  if(n==='SLACK_TEAM_ID')return {format:'Slack workspace/team id',example:'T01234567'};
  if(n==='LINEAR_API_KEY')return {format:'Linear API key',example:'lin_api_xxxxxxxxxxxxxxxx'};
  if(n==='ATLASSIAN_API_TOKEN')return {format:'Atlassian API token (single line)',example:'ATATT3xFfGF0xxxxxxxx'};
  if(n==='ATLASSIAN_EMAIL')return {format:'Atlassian account email',example:'you@example.com'};
  if(n==='ATLASSIAN_SITE_URL')return {format:'Atlassian site URL',example:'https://your-site.atlassian.net'};
  if(n==='AWS_PROFILE')return {format:'AWS CLI profile name',example:'default'};
  if(n==='AWS_REGION')return {format:'AWS region code',example:'us-east-1'};
  if(/(_URL|_URI|_ENDPOINT|_DSN|_WEBHOOK)$/.test(n))return {format:'URL / URI',example:'https://host/path or http://127.0.0.1:PORT/...'};
  if(/(_TOKEN|_KEY|_SECRET|_PASSWORD|_PASSWD|_PAT)$/.test(n))return {format:'Single-line secret string (no quotes)',example:'sk_live_xxxxxxxxxxxxxxxxxxxx'};
  if(/(_ROOT|_HOME|_DIR|_FOLDER|_PATH)$/.test(n))return {format:'Absolute folder path',example:'C:\\path\\to\\folder or /opt/path'};
  if(/(_HOST|_HOSTNAME)$/.test(n))return {format:'Hostname or IP address',example:'127.0.0.1 or db.example.com'};
  if(/_PORT$/.test(n))return {format:'Port number',example:'5432'};
  if(/(_EMAIL|_USER|_USERNAME)$/.test(n))return {format:'Account identifier / username',example:'user@example.com'};
  return {format:'Single-line text value (no surrounding quotes)',example:'your-value'};
}
function envRequirementRows(env){
  const out=[];
  for(const a of (env||[])){
    const r=a.requires||[];
    if(!r.length){out.push({group:0,order:0,state:'none',adapter:a.id,status:a.status,envName:'',set:null,connected:false,row:a});continue;}
    for(const e of r){
      const connected=!!e.connected&&!e.set;
      const state=e.set?'set':(connected?'connected':'not-set');
      const order=e.set?0:(connected?1:2);
      out.push({group:(e.set||connected)?1:2,order:order,state:state,adapter:a.id,status:a.status,envName:e.name,set:!!e.set,connected:connected,row:a});
    }
  }
  out.sort(function(x,y){return (x.group-y.group)||(x.order-y.order)||String(x.adapter).localeCompare(String(y.adapter))||String(x.envName).localeCompare(String(y.envName));});
  return out;
}
function envSourceText(source){
  if(source==='adapter')return 'adapter settings';
  if(source==='secret-file')return 'secret file';
  if(source==='process')return 'process env';
  return '';
}
async function loadEnv(){
  try{
    const d=await j('/api/secrets');const entries=envRequirementRows(d.env||[]);const rows=[];
    let noEnv=0,setCount=0,connectedCount=0,notSetCount=0;
    for(const item of entries){
      const a=item.row;
      if(a.status==='disabled')continue;
      const adapterCell='<b>'+esc(a.id)+'</b>';
      if(item.group===0){noEnv++;rows.push('<tr data-env-group="none"><td>'+adapterCell+'</td><td class="muted">&mdash; none &mdash;</td><td><span class="badge">no env required</span></td><td></td></tr>');continue;}
      const raw=(a.requires||[]).find(function(x){return x.name===item.envName;})||{};
      const e={name:item.envName,set:item.set,connected:item.connected,optional:!!raw.optional,source:raw.source||null};
      const fmt=envFormat(e.name);
      const infoTitle='Format: '+fmt.format+' | Example: '+fmt.example;
      const infoBtn='<button type="button" class="info-btn" data-act="env-info" data-adapter="'+esc(a.id)+'" data-name="'+esc(e.name)+'" data-set="'+(e.set?'1':'0')+'" data-connected="'+(e.connected?'1':'0')+'" title="'+esc(infoTitle)+'" aria-label="Show format and example for '+esc(e.name)+'">i</button>';
      const actions=e.set
        ?'<button type="button" class="btn-xs" data-act="env-edit" data-adapter="'+esc(a.id)+'" data-name="'+esc(e.name)+'" data-set="1">Update</button><button type="button" class="btn-xs danger" data-act="env-clear" data-adapter="'+esc(a.id)+'" data-name="'+esc(e.name)+'">Clear</button>'
        :'<button type="button" class="btn-xs" data-act="env-edit" data-adapter="'+esc(a.id)+'" data-name="'+esc(e.name)+'" data-set="0">Set value</button>';
      let statusCell;
      if(e.set){
        setCount++;
        const src=envSourceText(e.source);
        statusCell='<span class="badge ok">set</span>'+(src?'<div class="muted small">from '+esc(src)+'</div>':'');
      } else if(e.connected){
        connectedCount++;
        statusCell='<span class="badge ok" title="External adapter is already connected / ready; env var not set. Use Set value to supply credentials or override.">connected</span><div class="muted small">'+(e.optional?'optional':'adapter connected')+' &middot; set value to override</div>';
      } else {
        notSetCount++;
        statusCell='<span class="badge warn">not set</span>';
      }
      rows.push('<tr data-env-group="'+(e.set?'set':(e.connected?'connected':'not-set'))+'" data-env-state="'+(e.set?'set':(e.connected?'connected':'not-set'))+'"><td>'+adapterCell+'</td><td><code>'+esc(e.name)+'</code>'+infoBtn+(e.optional?' <span class="badge">optional</span>':'')+'</td><td>'+statusCell+'</td><td class="nowrap"><span class="row-actions nowrap">'+actions+'</span></td></tr>');
    }
    const es=$('#envSummary');if(es)es.textContent=noEnv+' no env · '+setCount+' set · '+connectedCount+' connected · '+notSetCount+' not set';
    $('#envTable').innerHTML=rows.join('')||'<tr><td colspan="4" class="muted">No env requirements</td></tr>';
  }catch(e){$('#envTable').innerHTML='<tr><td colspan="4" class="muted">'+esc(e.message)+'</td></tr>';}
}
function openEnvInfo(adapterId,name,isSet,isConnected){
  const fmt=envFormat(name);
  const statusBadge=isSet?'<span class="badge ok">set</span>':(isConnected?'<span class="badge ok">connected</span>':'<span class="badge warn">not set</span>');
  const note=isSet?'':(isConnected?'<div class="field-help" style="margin-top:8px">This external adapter is already connected/ready with this variable unset (default/keyless/existing connection). Click <b>Set value</b> to supply credentials or override it.</div>':'');
  const html='<div class="adapter-guide"><div><b>'+esc(name)+'</b> for adapter <b>'+esc(adapterId)+'</b> &middot; status: '+statusBadge+'</div></div>'
    +'<div class="env-format-box"><b>Expected format:</b> '+esc(fmt.format)+'<br><span class="mono">Example: '+esc(fmt.example)+'</span></div>'+note
    +'<div class="field-help" style="margin-top:8px">Enter as a single line without surrounding quotes. Values are stored locally in <code>adapters.'+esc(adapterId)+'.envVars</code> and stay masked in tables, APIs and exports.</div>'
    +'<div class="form-actions" style="margin-top:12px"><button type="button" class="btn-sm" id="envInfoClose">Close</button><button type="button" id="envInfoEdit">'+(isSet?'Update value':'Set value')+'</button></div>';
  openModal('Format — '+name,html);
  $('#envInfoClose').onclick=closeModal;
  $('#envInfoEdit').onclick=function(){openEnvModal(adapterId,name,isSet);};
}
function envSourceLabel(source,adapterId){
  if(source==='adapter')return 'Currently loaded from adapter settings (marina.config.json → adapters.'+adapterId+'.envVars). Edit and save to replace it.';
  if(source==='secret-file')return 'Currently set by a secret file; saving here stores an adapter-level override.';
  if(source==='process')return 'Currently set by the process environment; saving here stores an adapter-level override.';
  return 'No stored value found — enter a value to set it.';
}
function openEnvModal(adapterId,name,isSet){
  const title=(isSet?'Update':'Set')+' environment variable — '+name;
  const fmt=envFormat(name);
  const firstExample=String(fmt.example).split(' or ')[0];
  const html='<div class="adapter-guide"><div><b>'+esc(name)+'</b> for adapter <b>'+esc(adapterId)+'</b>.<br>Saving stores the value in <code>marina.config.json</code> under <code>adapters.'+esc(adapterId)+'.envVars</code> (local-only, masked in tables/APIs/exports) and restarts the adapter to apply it.</div></div>'
    +'<div class="env-format-box"><b>Expected format:</b> '+esc(fmt.format)+'<br><span class="mono">Example: '+esc(fmt.example)+'</span></div>'
    +'<label class="field-label" for="envValueInput">Value</label>'
    +'<div class="row"><input id="envValueInput" type="password" autocomplete="off" spellcheck="false" placeholder="'+(isSet?'Loading current value…':'e.g. '+esc(firstExample))+'" style="flex:1;min-width:260px"><button type="button" id="envRevealBtn" class="btn-sm">Show</button></div>'
    +'<div class="field-help" id="envSourceNote" style="margin-top:6px">'+(isSet?'Loading current value…':'Enter the value as a single line (no surrounding quotes). It is stored locally and masked in tables/config/API responses; click Show to review it while typing.')+'</div>'
    +'<div class="form-actions" style="margin-top:12px"><span class="inline-msg" id="envModalMsg" role="status"></span><button type="button" class="btn-sm" id="envCancelBtn">Cancel</button><button type="submit" id="envSaveBtn">Save &amp; apply</button></div>';
  openModal(title,'<form id="envForm" class="adapter-form">'+html+'</form>');
  let userEdited=false;
  const input=$('#envValueInput');
  input.addEventListener('input',function(){userEdited=true;});
  if(isSet){
    j('/api/env/get',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({adapter:adapterId,name:name,reveal:true})}).then(function(r){
      const i=$('#envValueInput');const note=$('#envSourceNote');if(!i)return;
      if(r&&r.set&&r.value!=null){if(!userEdited)i.value=r.value;i.placeholder='Enter value for '+name;}
      else{i.placeholder='No stored value — enter a new value';}
      if(note)note.textContent=envSourceLabel(r&&r.source,adapterId);
    }).catch(function(e){const note=$('#envSourceNote');if(note)note.textContent='Could not load current value: '+e.message;});
  }
  setTimeout(function(){const i=$('#envValueInput');if(i)i.focus();},0);
  $('#envRevealBtn').onclick=function(){const i=$('#envValueInput');if(!i)return;const show=i.type==='password';i.type=show?'text':'password';this.textContent=show?'Hide':'Show';};
  $('#envCancelBtn').onclick=closeModal;
  $('#envValueInput').addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();const b=$('#envSaveBtn');if(b)b.click();}});
  $('#envForm').onsubmit=async function(ev){
    ev.preventDefault();
    const val=$('#envValueInput').value;
    if(!String(val||'').length){$('#envModalMsg').textContent='Enter a value to continue';return;}
    const btn=$('#envSaveBtn');btn.disabled=true;$('#envModalMsg').textContent='Saving and restarting adapter…';
    try{
      await j('/api/env/set',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({adapter:adapterId,name:name,value:val})});
      closeModal();toast('Set '+name+' for '+adapterId,'ok');await refresh();
    }catch(e){$('#envModalMsg').textContent='Save failed: '+e.message;btn.disabled=false;}
  };
}
$('#envTable').addEventListener('click',async function(ev){
  const info=ev.target.closest('button[data-act="env-info"]');
  if(info){openEnvInfo(info.dataset.adapter,info.dataset.name,info.dataset.set==='1',info.dataset.connected==='1');return;}
  const edit=ev.target.closest('button[data-act="env-edit"]');
  if(edit){openEnvModal(edit.dataset.adapter,edit.dataset.name,edit.dataset.set==='1');return;}
  const clear=ev.target.closest('button[data-act="env-clear"]');
  if(clear){
    const id=clear.dataset.adapter,name=clear.dataset.name;
    if(!await uiConfirm('Clear '+name+' for adapter '+id+'?'))return;
    clear.disabled=true;
    try{
      await j('/api/env/set',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({adapter:id,name:name,value:null})});
      toast('Cleared '+name+' for '+id,'ok');await refresh();
    }catch(e){toast('Clear failed: '+e.message,'bad');clear.disabled=false;}
  }
});
async function loadConfigView(){try{const d=await j('/api/config');const c=d.config||{};CONFIG_OBJ=c;const files=(c.secrets&&c.secrets.files)||[];if(document.activeElement!==$('#secretFilesBox'))$('#secretFilesBox').value=files.join('\n');$('#configView').textContent=JSON.stringify(c,null,2);}catch(e){$('#configView').textContent='Config load failed: '+e.message;}}
async function loadProjects(){
  try{const d=await j('/api/projects');
    skPopulateProjectSel(d);
    $('#projTable').innerHTML=(d.projects||[]).map(p=>'<tr><td><b>'+esc(p.name)+'</b></td><td class="muted mono" style="font-size:11.5px">'+esc(p.path)+'</td><td class="muted nowrap">'+esc(String(p.lastUsedAt||'').slice(0,19).replace('T',' '))+'</td><td>'+(p.active?'<span class="badge ok">active</span>':'')+'</td><td><div style="display:grid;grid-template-columns:64px 112px 84px;gap:6px;align-items:center">'+(p.active?'<span></span>':'<button data-act="proj-switch" data-path="'+esc(p.path)+'" class="btn-xs" style="width:100%;white-space:nowrap">Use</button>')+'<button data-act="proj-settings" data-path="'+esc(p.path)+'" class="btn-xs" style="width:100%;white-space:nowrap">&#9881; Settings</button>'+(p.active?'<button data-act="proj-remove" data-path="'+esc(p.path)+'" class="btn-xs danger" style="width:100%;white-space:nowrap" disabled title="The active project cannot be removed. Switch to another project first.">Remove</button>':'<button data-act="proj-remove" data-path="'+esc(p.path)+'" class="btn-xs danger" style="width:100%;white-space:nowrap">Remove</button>')+'</div></td></tr>').join('')||'<tr><td colspan="5" class="muted">No projects registered</td></tr>';
  }catch(e){$('#projMsg').textContent='Projects load failed: '+e.message;}
}
async function openProjectSettings(projPath){
  try{
    const d=await j('/api/projects');
    const p=(d.projects||[]).find(function(x){return x.path===projPath;})||{name:projPath,path:projPath};
    const c=await j('/api/config');const ci=c.config||c.currentConfig||{};
    const isActive=!!p.active;
    const rows=[
      ['Name',p.name||'—'],
      ['Status',isActive?'active':'not active'],
      ['Folder',p.path],
      ['Folder exists',p.exists===false?'no (missing)':'yes'],
      ['Last used',String(p.lastUsedAt||'').slice(0,19).replace('T',' ')||'—'],
      ['Config file',p.configPath||'—'],
      ['Config source',p.configSource==='project'?'this project (marina.config.json)':'global (~/.marina)'],
    ];
    if(isActive){
      const modes=ci.activeModes||ci.modes||(ci.mode?[ci.mode]:[]);
      rows.push(['Active modes',modes.join(', ')||'—']);
      rows.push(['Context',ci.context||'—']);
      rows.push(['Language servers',(ci.languageServers||[]).join(', ')||'—']);
      rows.push(['File encoding',ci.fileEncoding||'—']);
    }
    const html='<div class="table-wrap"><table class="kv">'+rows.map(function(r){return '<tr><th>'+esc(r[0])+'</th><td>'+esc(String(r[1]))+'</td></tr>';}).join('')+'</table></div>'
      +'<div class="row" style="margin-top:12px">'
      +(isActive?'':'<button id="projSetUse" type="button">Use this project</button>')
      +'<button id="projSetCopy" type="button">Copy folder path</button>'
      +'<button id="projSetRemove" type="button" class="btn-sm danger"'+(isActive?' disabled title="The active project cannot be removed. Switch to another project first."':'')+'>Remove from registry</button>'
      +'</div><p class="muted" style="margin-top:10px;font-size:12.5px;line-height:1.5">Removing a project unregisters it and deletes only its .specify planning folder (features, bugfix dossiers, idea assessments) when present — no other project files are deleted. Modes, context and language servers belong to the <b>active</b> project: use this project first, then adjust them in Projects &amp; modes.</p>';
    openModal('Project settings — '+(p.name||''),html);
    const useBtn=$('#projSetUse');if(useBtn)useBtn.onclick=async()=>{try{await j('/api/projects/switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:p.path})});closeModal();toast('Project switched','ok');refresh();}catch(e){toast('Switch failed: '+e.message,'bad');}};
    const copyBtn=$('#projSetCopy');if(copyBtn)copyBtn.onclick=function(){copyText(p.path,'Folder path copied');};
    const remBtn=$('#projSetRemove');if(remBtn)remBtn.onclick=async()=>{if(!await uiConfirm('Remove this project from the registry? This also permanently deletes its .specify planning folder (features, bugfix dossiers, idea assessments) when present. Other project files are not deleted.','Remove project'))return;try{const r=await j('/api/projects/remove',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:p.path})});closeModal();toast(r&&r.specKit&&r.specKit.removed?'Project removed and .specify planning folder deleted':'Project removed from registry','ok');loadProjects();}catch(e){toast('Remove failed: '+e.message,'bad');}};
  }catch(e){toast('Project settings failed: '+e.message,'bad');}
}
let MODE_LIST=[];
let MODE_ACTIVE=[];
let CONTEXT_LIST=[];
let CONTEXT_ACTIVE='';
function modeDescription(id){const m=MODE_LIST.find(function(x){return x.id===id;});return m?m.description:'';}
function contextDescription(id){const c=CONTEXT_LIST.find(function(x){return x.id===id;});return c?c.description:'';}
function contextInfoText(id,state){const c=CONTEXT_LIST.find(function(x){return x.id===id;});if(!c)return '';const parts=[];parts.push((state==='active'?'Active: ':'Selected: ')+c.name+'.');parts.push('This connects Marina with '+c.name+'.');if(c.transport==='http')parts.push('First run this command: marina mcp --http --port 4312 --token YOUR_SECRET');if(state==='active')parts.push('Next steps: 1) Click Export config. 2) Copy the config. 3) Paste it in '+c.configPath+'. 4) Restart '+c.name+'.');else parts.push('Next steps: 1) Click Use context. 2) Click Export config. 3) Paste the config in '+c.configPath+'. 4) Restart '+c.name+'.');return parts.join(' ');}
function renderModeChips(){
  const el=$('#modeChips');if(!el)return;
  const ids=MODE_ACTIVE.length?MODE_ACTIVE:['interactive'];
  el.innerHTML=ids.map(function(id){
    const m=MODE_LIST.find(function(x){return x.id===id;});
    return '<span class="chip" title="'+esc(m?m.description:'')+'"><b>'+esc(id)+'</b><button type="button" data-act="mode-remove" data-mode="'+esc(id)+'" title="Remove mode '+esc(id)+'" aria-label="Remove active mode '+esc(id)+'">×</button></span>';
  }).join('');
}
function applyModesInfo(info){
  if(!info)return;
  MODE_ACTIVE=(info.activeModes&&info.activeModes.length)?info.activeModes.slice():[info.active||'interactive'];
  if(Array.isArray(info.modes))MODE_LIST=info.modes;
  renderModeChips();
  const activeSet=new Set(MODE_ACTIVE);
  if($('#modeSel'))$('#modeSel').innerHTML=MODE_LIST.map(function(x){return '<option value="'+esc(x.id)+'"'+(activeSet.has(x.id)?' selected':'')+'>'+esc(x.name)+' ('+esc(x.id)+')'+(activeSet.has(x.id)?' ✓':'')+'</option>';}).join('');
}
async function loadModesContexts(){
  try{
    const prevSel=$('#modeSel')?$('#modeSel').value:'';
    const m=await j('/api/modes');MODE_LIST=m.modes||[];applyModesInfo(m);
    if(prevSel&&MODE_LIST.some(function(x){return x.id===prevSel;})&&$('#modeSel'))$('#modeSel').value=prevSel;
    $('#modeDesc').textContent=(MODE_ACTIVE.length>1?'Active modes: '+MODE_ACTIVE.join(', ')+' — ':'')+modeDescription($('#modeSel').value||m.active);
    const c=await j('/api/contexts');CONTEXT_LIST=c.contexts||[];CONTEXT_ACTIVE=c.active||'';$('#ctxSel').innerHTML=CONTEXT_LIST.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===c.active?' selected':'')+'>'+esc(x.name)+' ('+esc(x.id)+')'+(x.source==='custom'?' [custom]':'')+'</option>').join('');
    $('#ctxDesc').textContent=contextInfoText($('#ctxSel').value||c.active,$('#ctxSel').value===c.active?'active':'selected');
  }catch(e){$('#modeDesc').textContent='Modes load failed: '+e.message;}
}
let APP_COMMANDS=[];
let APP_COMMANDS_BASELINE=null;
let APP_COMMANDS_SELECTED={};
function renderAppCommands(){
  const q=((($('#appCommandsSearch')||{}).value)||'').toLowerCase();
  const list=(APP_COMMANDS||[]).filter(function(p){return !q||((p.name||'')+' '+(p.description||'')+' '+(p.adapter||'')).toLowerCase().includes(q);});
  const groups=new Map();
  for(const p of list){const k=p.adapter||'unknown';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(p);}
  const keys=[...groups.keys()].sort(function(a,b){return a.localeCompare(b);});
  let html='';
  for(const k of keys){
    const arr=groups.get(k).sort(function(x,y){return String(x.name).localeCompare(String(y.name));});
    const own=arr.some(function(p){return p.own;});
    const leftArr=arr.filter(function(p){return !p.disabled;});
    const rightArr=arr.filter(function(p){return p.disabled;});
    let sel=APP_COMMANDS_SELECTED[k];
    const fullForAdapter=(APP_COMMANDS||[]).filter(function(p){return (p.adapter||'unknown')===k;});
    if(!sel||!fullForAdapter.some(function(p){return p.name===sel;})){const fullLeft=fullForAdapter.filter(function(p){return !p.disabled;});const fullRight=fullForAdapter.filter(function(p){return p.disabled;});sel=(fullLeft[0]||fullRight[0]||leftArr[0]||rightArr[0]||{}).name;}
    if(sel)APP_COMMANDS_SELECTED[k]=sel;
    const chosen=arr.find(function(p){return p.name===sel;})||arr[0];
    html+='<h3 style="margin:16px 0 8px">'+esc(k)+' <span class="badge '+(own?'ok':'')+'">'+(own?'own':'external')+'</span> <span class="muted small">'+leftArr.length+' active · '+rightArr.length+' available to add</span></h3>';
    html+='<div class="grid-2">';
    // LEFT box: available commands (not in OpenCode until added)
    html+='<div class="card" style="padding:12px"><div class="muted small" style="margin-bottom:6px"><b>Available to add</b> — not in OpenCode commands yet. Add moves a command to the right box (Active).</div><div class="table-wrap" style="max-height:320px"><table><tbody>';
    if(rightArr.length){for(const p of rightArr){
      const isSel=p.name===sel;
      html+='<tr data-cmd-pick="'+esc(p.name)+'" data-cmd-adapter="'+esc(k)+'" style="cursor:pointer;opacity:.75'+(isSel?';background:var(--accent-soft)':'')+'"><td class="mono">/marina:'+esc(p.name)+'</td><td class="nowrap" style="text-align:right"><span class="row-actions nowrap end"><button type="button" class="btn-xs" style="min-width:54px" data-cmd-view="'+esc(p.name)+'" data-cmd-adapter="'+esc(k)+'">View</button><button type="button" class="btn-xs" style="min-width:76px" data-cmd-toggle="'+esc(p.name)+'" data-enabled="true">Add</button></span></td></tr>';
    }}else{html+='<tr><td class="muted">All commands of this adapter are active.</td></tr>';}
    html+='</tbody></table></div></div>';
    // RIGHT box: active commands (these reflect in OpenCode)
    html+='<div class="card" style="padding:12px"><div class="muted small" style="margin-bottom:6px"><b>Active in commands</b> — these reflect in OpenCode. Remove moves a command to the left box.</div><div class="table-wrap" style="max-height:320px"><table><tbody>';
    if(leftArr.length){for(const p of leftArr){
      const isSel=p.name===sel;
      html+='<tr data-cmd-pick="'+esc(p.name)+'" data-cmd-adapter="'+esc(k)+'" style="cursor:pointer'+(isSel?';background:var(--accent-soft)':'')+'"><td class="mono">/marina:'+esc(p.name)+'</td><td class="nowrap" style="text-align:right"><span class="row-actions nowrap end"><button type="button" class="btn-xs" style="min-width:54px" data-cmd-view="'+esc(p.name)+'" data-cmd-adapter="'+esc(k)+'">View</button><button type="button" class="btn-xs" style="min-width:76px" data-cmd-toggle="'+esc(p.name)+'" data-enabled="false">Remove</button></span></td></tr>';
    }}else{html+='<tr><td class="muted">Nothing here yet — add commands from the left box.</td></tr>';}
    html+='</tbody></table></div></div>';
    html+='</div>';
  }
  const body=$('#appCommandsBody');if(body)body.innerHTML=html||'<p class="muted">No commands match this filter.</p>';
  const cnt=$('#appCommandsCount');if(cnt){const vis=(APP_COMMANDS||[]).filter(function(p){return !p.disabled;}).length;const hid=(APP_COMMANDS||[]).length-vis;cnt.textContent=vis+' active · '+hid+' available';}
}
function findCommandPrompt(name,adapter){return (APP_COMMANDS||[]).find(function(p){return p.name===name&&(!adapter||p.adapter===adapter);});}
function openCommandDetails(p){
  if(!p)return;
  const argsTxt=(p.arguments||[]).length?(p.arguments.map(function(a){return '- '+a.name+(a.required?' (required)':'')+(a.description?' — '+a.description:'');}).join('\n')):'No arguments';
  const body='/marina:'+p.name+'\n\n'+(p.description||'—')+'\n\nFrom: '+p.adapter+' ('+(p.own?'own':'external')+')\nStatus: '+(p.disabled?'Available to add (not in OpenCode commands)':'Active in OpenCode commands')+'\n\nArguments:\n'+argsTxt;
  openPreviewModal('Command details','/marina:'+p.name,body,'Copy details');
  const cb=$('#previewCopyBtn');
  if(cb){
    const grp=document.createElement('span');grp.className='row-actions nowrap';
    if(cb.parentNode){cb.parentNode.insertBefore(grp,cb);grp.appendChild(cb);}
    grp.insertAdjacentHTML('beforeend','<button type="button" class="btn-xs" id="cmdPopupCopy">Copy command</button><button type="button" class="btn-xs" id="cmdPopupToggle">'+(p.disabled?'Add to commands':'Remove from commands')+'</button>');
    const cp=$('#cmdPopupCopy');if(cp)cp.onclick=function(){copyText('/marina:'+p.name,'Command copied');};
    const tp=$('#cmdPopupToggle');if(tp)tp.onclick=async function(){
      const cur=findCommandPrompt(p.name,p.adapter)||p;
      if(!cur.disabled&&!await uiConfirm('Remove /marina:'+cur.name+' from commands? It will move to Available after reconnect.'))return;
      try{const r=await j('/api/app-commands/toggle',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:cur.name,enabled:!!cur.disabled})});closeModal();toast((cur.disabled?('Command shown: /marina:'+cur.name):('Command hidden: /marina:'+cur.name))+(r.persisted===false?' (session only — no config file)':''),'ok');loadAppCommands();}
      catch(e){toast('Toggle failed: '+e.message,'bad');}
    };
  }
}
async function loadAppCommands(){
  try{
    const results=await Promise.all([j('/api/prompts?scope=all&includeDisabled=1'), j('/api/contexts').catch(function(){return null;})]);
    const d=results[0];
    const cx=results[1];
    if(cx&&cx.active){const cs=$('#appCommandsContext');if(cs)cs.textContent='Active context: '+cx.active+' — same commands for every context.';}
    const list=d.prompts||[];
    const names=new Set(list.filter(function(p){return !p.disabled;}).map(function(p){return p.name;}));
    if(APP_COMMANDS_BASELINE){
      const added=[...names].filter(function(n){return !APP_COMMANDS_BASELINE.has(n);});
      const removed=[...APP_COMMANDS_BASELINE].filter(function(n){return !names.has(n);});
      if(added.length||removed.length)toast('App commands changed (+'+added.length+' -'+removed.length+'). Restart/reconnect your client marina MCP session to take effect in its commands.','bad');
    }
    APP_COMMANDS_BASELINE=names;
    APP_COMMANDS=list;
    const liveAdapters=new Set(list.map(function(p){return p.adapter||'unknown';}));
    for(const k of Object.keys(APP_COMMANDS_SELECTED))if(!liveAdapters.has(k))delete APP_COMMANDS_SELECTED[k];
    renderAppCommands();
  }catch(e){const b=$('#appCommandsBody');if(b)b.innerHTML='<p class="muted">Commands load failed: '+esc(e.message)+'</p>';}
}
async function loadAppSettings(){
  try{
    if(!MODE_LIST.length||!CONTEXT_LIST.length){try{await loadModesContexts();}catch(_e){}}
    const d=await j('/api/app-settings');const s=d;
    const setVal=(id,v)=>{const el=$(id);if(el)el.value=v;};
    const setChk=(id,v)=>{const el=$(id);if(el)el.checked=!!v;};
    setVal('#appHost',(s.dashboard||{}).host||'127.0.0.1');
    setVal('#appPort',(s.dashboard||{}).port||4310);
    setChk('#appAutoOpen',(s.dashboard||{}).autoOpen);
    setChk('#appPopup',(s.dashboard||{}).popup!==false);
    rememberNavHighlight((s.dashboard||{}).navHighlight==='click'?'click':'scroll');
    setVal('#appNavHighlightSel',NAV_HIGHLIGHT_MODE);
    const ts=$('#appTokenStatus');if(ts)ts.textContent=(s.dashboard||{}).tokenSet?'Token is set':'No token (loopback only)';
    setChk('#appAuditEnabled',(s.audit||{}).enabled!==false);
    setVal('#appAuditMax',(s.audit||{}).maxPreviewChars);
    const cs=$('#appContextSel');if(cs)cs.innerHTML=CONTEXT_LIST.map(function(x){return '<option value="'+esc(x.id)+'"'+(x.id===(s.defaults||{}).context?' selected':'')+'>'+esc(x.name)+' ('+esc(x.id)+')'+(x.source==='custom'?' [custom]':'')+'</option>';}).join('');
    const activeModes=(s.defaults||{}).modes||[];
    const mb=$('#appModesBox');if(mb)mb.innerHTML=MODE_LIST.map(function(m){return '<label class="chip" style="cursor:pointer"><input type="checkbox" data-app-mode="'+esc(m.id)+'"'+(activeModes.includes(m.id)?' checked':'')+'> '+esc(m.name)+'</label>';}).join('');
    setVal('#appEncodingSel',(s.defaults||{}).fileEncoding||'utf-8');
    setChk('#appLangAuto',(s.defaults||{}).languageServersAuto!==false);
    const st=s.storage||{};
    const rows=[['Marina home (MARINA_HOME)',st.home],['Global config',st.globalConfigPath],['Project config',st.projectConfigPath||'(using global config)'],['Audit log folder',st.auditDir],['Audit files',String(st.auditFiles||0)+' ('+Math.round((st.auditBytes||0)/1024)+' KB)'],['Global memory notes',st.globalMemoryNotes],['Project memory files (active project)',st.projectMemoryFiles],['Tools available',st.tools],['Adapters ready',String(st.adaptersReady||0)+' / '+String(st.adaptersTotal||0)]];
    const tb=$('#appStorageBody');if(tb)tb.innerHTML=rows.map(function(r){return '<tr><th>'+esc(r[0])+'</th><td>'+esc(String(r[1]==null?'—':r[1]))+'</td></tr>';}).join('');
    const ex2=$('#appAuditExport2');if(ex2)ex2.href='/api/audit/export';
  }catch(e){const m=$('#appSettingsMsg');if(m)m.textContent='App Settings load failed: '+e.message;}
}
async function postAppSettings(body,msgId,okText){
  try{const d=await j('/api/app-settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(d.dashboard&&d.dashboard.navHighlight)rememberNavHighlight(d.dashboard.navHighlight);
    let note=okText;
    if(d.restartRequired&&d.restartRequired.length)note+=' — restart Marina to apply: '+d.restartRequired.join(', ');
    const m=$(msgId);if(m)m.textContent=note;toast(note,'ok');loadAppSettings();loadModesContexts();loadStatus();loadConfigView();
    return d;
  }catch(e){const m=$(msgId);if(m)m.textContent='Save failed: '+e.message;return null;}
}
$('#appSettingsSave').onclick=async function(){
  await postAppSettings({dashboard:{host:$('#appHost').value.trim(),port:Number($('#appPort').value),autoOpen:$('#appAutoOpen').checked,popup:$('#appPopup').checked,navHighlight:$('#appNavHighlightSel').value}},'#appSettingsMsg','Dashboard settings saved');
};
$('#appAuditSave').onclick=async function(){
  await postAppSettings({audit:{enabled:$('#appAuditEnabled').checked,maxPreviewChars:Number($('#appAuditMax').value)}},'#appAuditMsg','Audit settings saved');
};
$('#appDefaultsSave').onclick=async function(){
  const modes=[];document.querySelectorAll('input[data-app-mode]:checked').forEach(function(x){modes.push(x.dataset.appMode);});
  await postAppSettings({context:$('#appContextSel').value,modes:modes,fileEncoding:$('#appEncodingSel').value,languageServersAuto:$('#appLangAuto').checked},'#appDefaultsMsg','Session defaults saved');
};
$('#appNavHighlightSel').addEventListener('change',async function(){
  const mode=this.value==='click'?'click':'scroll';
  const prev=NAV_HIGHLIGHT_MODE;
  rememberNavHighlight(mode);
  try{const d=await j('/api/app-settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dashboard:{navHighlight:mode}})});rememberNavHighlight((d.dashboard&&d.dashboard.navHighlight)||mode);toast('Menu highlight: '+(NAV_HIGHLIGHT_MODE==='click'?'locked to clicked item':'follows scroll'),'ok');}
  catch(e){this.value=prev;rememberNavHighlight(prev);toast('Menu highlight save failed: '+e.message,'bad');}
});
$('#appClearStats').onclick=async function(){if(!await uiConfirm('Clear token statistics? Audit evidence is kept.'))return;try{await j('/api/stats/tokens/clear',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});toast('Token statistics cleared','ok');loadAdvancedStatsSection();}catch(e){toast('Clear failed: '+e.message,'bad');}};
$('#appResetUsage').onclick=async function(){if(!await uiConfirm('Reset tool usage statistics and recent execution history? Audit log files are kept.'))return;try{const d=await j('/api/tool-usage/reset',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});const m=$('#appDataMsg');if(m)m.textContent='Tool usage reset at '+String(d.resetAt||'').slice(11,19)+' UTC';toast('Tool usage reset','ok');loadToolUsage();loadExecutions();loadStatus();loadAppSettings();loadAdvancedStatsSection();}catch(e){toast('Reset failed: '+e.message,'bad');}};
$('#appClearAudit').onclick=async function(){if(!await uiConfirm('Clear all local audit log data? This permanently deletes audit JSONL files and cannot be undone.'))return;try{const d=await j('/api/audit/clear',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:true})});const m=$('#appDataMsg');if(m)m.textContent='Cleared '+(d.files||0)+' audit file(s)';toast('Audit data cleared','ok');loadAudit();loadToolUsage();loadExecutions();loadStatus();loadAppSettings();loadAdvancedStatsSection();}catch(e){toast('Audit clear failed: '+e.message,'bad');}};
$('#appShutdownBtn').onclick=async function(){if(!await uiConfirm('Shut down the Marina server?'))return;try{await j('/api/shutdown',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:true})});}catch(e){}SERVER_STOPPED=true;if(USAGE_TIMER){try{clearInterval(USAGE_TIMER);}catch(_){}USAGE_TIMER=null;}document.body.innerHTML='<main style="padding:60px 24px;text-align:center;font-family:system-ui,sans-serif"><h2>Marina server stopped</h2><p style="color:#64748b">Shutdown complete. You can close this window and restart with marina start.</p></main>';};
let ALLTOOLS=[];
let TGL_PAGE=1;
const TGL_PAGE_SIZE=60;
function toolScopeOptions(){
  const sel=$('#tglScope');if(!sel)return;
  const cur=sel.value;
  const counts={};let own=0,ext=0;
  for(const t of ALLTOOLS){const k=t.adapterName||t.adapter;counts[k]=(counts[k]||0)+1;if(t.own)own++;else ext++;}
  const ownAdapters=Object.keys(counts).filter(a=>ALLTOOLS.some(t=>(t.adapterName||t.adapter)===a&&t.own)).sort();
  const extAdapters=Object.keys(counts).filter(a=>!ALLTOOLS.some(t=>(t.adapterName||t.adapter)===a&&t.own)).sort();
  let html='<option value="">all adapters ('+ALLTOOLS.length+')</option>';
  html+='<optgroup label="Scope"><option value="own">Own adapters ('+own+')</option><option value="external">External adapters ('+ext+')</option></optgroup>';
  if(ownAdapters.length)html+='<optgroup label="Own adapters">'+ownAdapters.map(function(a){return '<option value="adapter:'+esc(a)+'">'+esc(a)+' ('+esc(String(counts[a]||0))+')</option>';}).join('')+'</optgroup>';
  if(extAdapters.length)html+='<optgroup label="External / custom adapters">'+extAdapters.map(function(a){return '<option value="adapter:'+esc(a)+'">'+esc(a)+' ('+esc(String(counts[a]||0))+')</option>';}).join('')+'</optgroup>';
  sel.innerHTML=html;
  const valid=Array.from(sel.options).some(function(o){return o.value===cur;});
  sel.value=valid?cur:'';
}
async function loadToolToggles(){
  try{const d=await j('/api/tools/all');ALLTOOLS=d.tools||[];toolScopeOptions();TGL_PAGE=1;renderToolToggles();}
  catch(e){$('#tglCount').textContent='load failed: '+e.message;}
}
function renderToolToggles(){
  const q=($('#tglFilter').value||'').trim().toLowerCase();
  const scope=($('#tglScope')&&$('#tglScope').value)||'';
  const list=ALLTOOLS.filter(function(t){
    if(scope==='own'&&!t.own)return false;
    if(scope==='external'&&t.own)return false;
    if(scope.indexOf('adapter:')===0&&(t.adapterName||t.adapter)!==scope.slice(8))return false;
    if(!q)return true;
    return (String(t.name)+' '+String(t.description||'')+' '+String(t.adapterName||t.adapter||'')).toLowerCase().indexOf(q)>=0;
  }).slice().sort(function(a,b){return (Number(!!b.own)-Number(!!a.own))||String(a.adapterName||a.adapter).localeCompare(String(b.adapterName||b.adapter))||String(a.name).localeCompare(String(b.name));});
  const pages=Math.max(1,Math.ceil(list.length/TGL_PAGE_SIZE));
  if(TGL_PAGE>pages)TGL_PAGE=pages;if(TGL_PAGE<1)TGL_PAGE=1;
  const start=(TGL_PAGE-1)*TGL_PAGE_SIZE;const pageList=list.slice(start,start+TGL_PAGE_SIZE);
  $('#tglCount').textContent=list.length+' / '+ALLTOOLS.length+' tools';
  $('#tglList').innerHTML=pageList.map(function(t){
    const checked=!t.toggleDisabled&&!t.disabledByMode;
    const desc=String(t.description||'');
    const badges=(t.own?'<span class="badge ok">own</span>':'<span class="badge">external</span>')+(t.disabledByMode?'<span class="badge warn">mode</span>':'')+(t.toggleDisabled?'<span class="badge warn">disabled</span>':'');
    return '<label class="tool-toggle-row" title="'+esc(t.name+'\n'+desc)+'"><input type="checkbox" data-act="tool-tgl" data-tool="'+esc(t.name)+'"'+(checked?' checked':'')+(t.disabledByMode?' disabled title="Disabled by active mode"':'')+'><span class="tool-toggle-meta"><span class="tool-toggle-name">'+esc(t.name)+'<span class="tool-toggle-badges">'+badges+'</span></span><span class="tool-toggle-desc">'+esc(desc.length>170?desc.slice(0,170)+'…':desc)+'</span></span></label>';
  }).join('')||'<span class="muted">No tools match this filter.</span>';
  const pager=$('#tglPager');
  if(pager){
    const from=list.length?start+1:0;const to=Math.min(list.length,start+pageList.length);
    pager.innerHTML='<span>Showing '+from+'&ndash;'+to+' of '+list.length+' matching tools (page '+TGL_PAGE+' / '+pages+') &middot; descriptions cleaned and capped at 600 chars</span>'
      +'<span class="row"><button type="button" class="btn-xs" data-act="tgl-page" data-page="'+(TGL_PAGE-1)+'"'+(TGL_PAGE<=1?' disabled':'')+'>Prev</button><button type="button" class="btn-xs" data-act="tgl-page" data-page="'+(TGL_PAGE+1)+'"'+(TGL_PAGE>=pages?' disabled':'')+'>Next</button></span>';
  }
}
async function openCatalogAudit(){
  try{
    const a=await j('/api/tools/audit');
    const issues=a.issues||{};
    const rows=(a.adapters||[]).map(function(x){return '<tr><td><b>'+esc(x.adapterName||x.adapter)+'</b> '+(x.own?'<span class="badge ok">own</span>':'<span class="badge">external</span>')+'</td><td>'+esc(String(x.tools==null?0:x.tools))+'</td><td>'+esc(String(x.enabled==null?0:x.enabled))+'</td></tr>';}).join('');
    const reps=(a.replicaGroups||[]).slice(0,25).map(function(g){return '<tr><td class="mono">'+esc(g.tool)+'</td><td>'+esc(String(g.count==null?0:g.count))+'</td><td class="muted">'+esc((Array.isArray(g.adapters)?g.adapters:[]).join(', '))+'</td></tr>';}).join('');
    const html='<div class="stats-panel">'
      +'<div class="callout"><span aria-hidden="true">&#128269;</span><div><b>Catalog audit</b> checks every tool name, description, schema and duplicate baseline across ready adapters. Descriptions are sanitized (third-party MCP/IDE brand references removed) and capped at '+esc(String(a.descriptionMaxChars==null?600:a.descriptionMaxChars))+' chars for efficient context.</div></div>'
      +'<div class="kpi-grid" style="grid-template-columns:repeat(4,minmax(0,1fr))">'
      +'<div class="card"><div class="kpi-label">Tools</div><div class="kpi-value">'+esc(String(a.total||0))+'</div><div class="muted small">'+esc(String(a.own||0))+' own &middot; '+esc(String(a.external||0))+' external</div></div>'
      +'<div class="card"><div class="kpi-label">Enabled / disabled</div><div class="kpi-value">'+esc(String(a.enabled||0))+' / '+esc(String(a.disabled||0))+'</div><div class="muted small">persisted toggles + mode</div></div>'
      +'<div class="card"><div class="kpi-label">Brand / quality issues</div><div class="kpi-value">'+esc(String(issues.brandMatches||0))+'</div><div class="muted small">brand '+esc(String(issues.brandMatches||0))+' (fixed) &middot; missing desc '+esc(String(issues.missingDescription||0))+' &middot; missing schema '+esc(String(issues.missingSchema||0))+'</div></div>'
      +'<div class="card"><div class="kpi-label">Duplicate replicas</div><div class="kpi-value">'+esc(String(issues.duplicateBasenameGroups||0))+'</div><div class="muted small">'+esc(String(issues.duplicateBasenameTools||0))+' tools share a baseline across adapters</div></div>'
      +'</div>'
      +'<div class="stats-chart"><h4>Adapters</h4><div class="table-wrap"><table><thead><tr><th>Adapter</th><th>Tools</th><th>Enabled</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>'
      +'<div class="stats-chart"><h4>Duplicate baselines (own replicas may supersede external ones)</h4><div class="table-wrap"><table><thead><tr><th>Baseline</th><th>Count</th><th>Adapters</th></tr></thead><tbody>'+(reps||'<tr><td colspan="3" class="muted">No duplicate baselines</td></tr>')+'</tbody></table></div></div>'
      +'</div>';
    openModal('Tool catalog audit',html);
  }catch(e){toast('Catalog audit failed: '+e.message,'bad');}
}
async function loadMemory(){
  try{const d=await j('/api/memory');const notes=d.notes||[];const prev=$('#memSel').value;
    if($('#kpiMemory'))$('#kpiMemory').textContent=notes.length;
    if($('#memCountBadge'))$('#memCountBadge').textContent=notes.length+' note'+(notes.length===1?'':'s');
    $('#memSel').innerHTML=notes.map(function(n){return '<option value="'+esc(n.id)+'">'+esc(n.title||n.id)+'</option>';}).join('')||'<option value="">(no memories)</option>';
    if(prev&&notes.some(function(n){return n.id===prev;}))$('#memSel').value=prev;
    $('#delMemBtn').disabled=!notes.length;
    const meb=$('#memEditBtn');if(meb)meb.disabled=!notes.length;
    $('#memTable').innerHTML=notes.map(function(n){return '<tr data-mem-row="'+esc(n.id)+'" style="cursor:pointer" title="Click to open"><td><b>'+esc(n.title||n.id)+'</b> '+(n.project?'<span class="badge" title="Only for project '+esc(n.project)+'">'+esc(n.project)+'</span>':'<span class="muted small">(all projects)</span>')+'</td><td>'+(Array.isArray(n.tags)&&n.tags.length?n.tags.map(function(t){return '<span class="badge" style="margin:1px 3px 1px 0">'+esc(t)+'</span>';}).join(''):'<span class="muted">&mdash;</span>')+'</td><td class="muted nowrap">'+esc(String(n.updatedAt||'').slice(0,19).replace('T',' '))+'</td><td class="muted">'+esc(n.snippet||'')+'</td></tr>';}).join('')||'<tr><td colspan="4" class="muted">No memories yet &mdash; click + Add Memory</td></tr>';
  }catch(e){$('#memMsg').textContent='Memory load failed: '+e.message;}
  loadProjectMemories();
}
let PM_LIST=[];
async function loadProjectMemories(){
  try{const d=await j('/api/project-memory');PM_LIST=d.memories||[];
    if($('#pmCountBadge'))$('#pmCountBadge').textContent=PM_LIST.length+' file'+(PM_LIST.length===1?'':'s');
    const sel=$('#pmSel');if(sel){const prev=sel.value;sel.innerHTML=PM_LIST.map(function(m){return '<option value="'+esc(m.name)+'">'+esc(m.title||m.name)+' ('+esc(m.name)+')</option>';}).join('')||'<option value="">(no project memories yet)</option>';if(prev&&PM_LIST.some(function(m){return m.name===prev;}))sel.value=prev;}
    const rb=$('#pmReadBtn'),db=$('#pmDelBtn'),eb=$('#pmEditBtn');if(rb)rb.disabled=!PM_LIST.length;if(db)db.disabled=!PM_LIST.length;if(eb)eb.disabled=!PM_LIST.length;
    const pmt=$('#pmTable');if(pmt)pmt.innerHTML=PM_LIST.map(function(m){return '<tr data-pm-row="'+esc(m.name)+'" style="cursor:pointer" title="Click to open"><td><b>'+esc(m.title||m.name)+'</b> <span class="muted small">'+esc(m.name)+'</span></td><td>'+(Array.isArray(m.tags)&&m.tags.length?m.tags.map(function(t){return '<span class="badge" style="margin:1px 3px 1px 0">'+esc(t)+'</span>';}).join(''):'<span class="muted">&mdash;</span>')+'</td><td class="muted nowrap">'+esc(String(m.updatedAt||'').slice(0,19).replace('T',' '))+'</td><td class="muted">'+esc(m.snippet||'')+'</td></tr>';}).join('')||'<tr><td colspan="4" class="muted">No project memories yet &mdash; click + Add project memory</td></tr>';
  }catch(e){const m=$('#pmMsg');if(m)m.textContent='Project memories load failed: '+e.message;}
}
let lastModalFocus=null;
function modalFocusables(){const modal=$('#modal');if(!modal)return [];return Array.prototype.slice.call(modal.querySelectorAll('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')).filter(function(el){return el.offsetParent!==null;});}
function openModal(title,bodyHtml){if(pendingUiConfirm){const r=pendingUiConfirm;pendingUiConfirm=null;r(false);}lastModalFocus=document.activeElement;$('#modalTitle').textContent=title;$('#modalBody').innerHTML=bodyHtml||'';$('#modal').classList.remove('hidden');const card=document.querySelector('#modal .modalCard');if(card)card.classList.toggle('stats-modal',title==='Advanced Stats');setTimeout(function(){try{const f=modalFocusables();if(f.length)f[0].focus();else $('#modalClose').focus();}catch(e){}},0);}
let pendingUiConfirm=null;
function closeModal(){const restore=lastModalFocus;lastModalFocus=null;$('#modal').classList.add('hidden');$('#modalBody').innerHTML='';const card=document.querySelector('#modal .modalCard');if(card)card.classList.remove('stats-modal');if(pendingUiConfirm){const r=pendingUiConfirm;pendingUiConfirm=null;r(false);}if(restore&&document.contains(restore)&&typeof restore.focus==='function'){try{restore.focus();}catch(e){}}}
function uiConfirm(message,confirmLabel){
  return new Promise(function(resolve){
    if(pendingUiConfirm){const prev=pendingUiConfirm;pendingUiConfirm=null;prev(false);}
    let settled=false;
    const html='<p style="margin:0 0 16px;line-height:1.55">'+esc(message)+'</p><div class="row"><button type="button" id="uiConfirmYes" class="btn-sm danger">'+esc(confirmLabel||'Confirm')+'</button><button type="button" class="btn-sm" id="uiConfirmNo">Cancel</button></div>';
    openModal('Please confirm',html);
    pendingUiConfirm=resolve;
    const done=function(v){if(settled)return;settled=true;if(pendingUiConfirm===resolve)pendingUiConfirm=null;closeModal();resolve(v);};
    const y=$('#uiConfirmYes'),n=$('#uiConfirmNo');
    if(y)y.onclick=function(){done(true);};
    if(n)n.onclick=function(){done(false);};
  });
}
$('#modalClose').onclick=closeModal;
$('#modal').addEventListener('click',function(ev){if(ev.target===$('#modal'))closeModal();});

/* ---------- Command palette ---------- */
const SECTIONS=[
  {id:'sec-overview',label:'Overview',hint:'KPIs, health and current configuration'},
  {id:'sec-advanced-stats',label:'Advanced Stats',hint:'Token usage, tool calls and runtime details'},
  {id:'sec-memory',label:'Memory',hint:'Persistent notes and resources'},
  {id:'sec-workspace',label:'Projects & modes',hint:'Project registry, modes and contexts'},
  {id:'sec-adapters',label:'Adapters',hint:'Adapter status, toggles and configuration'},
  {id:'sec-lsp',label:'LSP servers',hint:'Language server availability, sync and opt-in install'},
  {id:'sec-tools',label:'Tools & playground',hint:'Tool catalog, call tools and enable/disable'},
  {id:'sec-resources',label:'Resources & prompts',hint:'Read resources and render prompts'},
  {id:'sec-usage',label:'Usage & executions',hint:'Tool usage bars and execution queue'},
  {id:'sec-policy',label:'Policy',hint:'Allow/deny JSON policy editor'},
  {id:'sec-secrets',label:'Security & environment',hint:'Secret files, env requirements and raw config'},
  {id:'sec-audit',label:'Audit log',hint:'Recent audit entries and JSONL export'},
  {id:'sec-app-settings',label:'App Settings',hint:'Dashboard server, audit, session defaults and storage settings'},
  {id:'sec-app-commands',label:'App Commands',hint:'Move OpenCode commands between Available and Active per adapter'},
  {id:'sec-start',label:'Need Help! (Start here)',hint:'Plain-language quick start, coding workflows, agent connection and glossary'}
];
function openPalette(){$('#palette').classList.remove('hidden');$('#paletteInput').value='';renderPalette();setTimeout(function(){$('#paletteInput').focus();},0);}
function closePalette(){$('#palette').classList.add('hidden');}
function renderPalette(){
  const q=($('#paletteInput').value||'').toLowerCase().trim();
  const secs=SECTIONS.filter(function(s){return !q||s.label.toLowerCase().includes(q)||s.hint.toLowerCase().includes(q);});
  const tools=TOOLS.filter(function(t){return q&&(t.name.toLowerCase().includes(q)||(t.description||'').toLowerCase().includes(q));}).slice(0,12);
  let html='';
  if(secs.length){
    html+='<div class="muted small" style="padding:7px 10px 3px;font-weight:650;text-transform:uppercase;letter-spacing:.07em">Sections</div>';
    html+=secs.map(function(s){return '<button class="palette-item" type="button" data-pal-section="'+esc(s.id)+'"><span class="palette-kind">section</span><span class="palette-label">'+esc(s.label)+'</span><span class="palette-desc">'+esc(s.hint||'')+'</span></button>';}).join('');
  }
  if(tools.length){
    html+='<div class="muted small" style="padding:10px 10px 3px;font-weight:650;text-transform:uppercase;letter-spacing:.07em">Tools</div>';
    html+=tools.map(function(t){return '<button class="palette-item" type="button" data-pal-tool="'+esc(t.name)+'"><span class="palette-kind">tool</span><span class="palette-label mono">'+esc(t.name)+'</span><span class="palette-desc">'+esc((t.description||'').slice(0,90))+'</span></button>';}).join('');
  }
  if(!html)html='<div class="palette-empty">No sections or tools match &ldquo;'+esc(q)+'&rdquo;</div>';
  $('#paletteResults').innerHTML=html;
}
function selectTool(name){
  if(!TOOLS.some(function(t){return t.name===name;}))return;
  if($('#toolFilter').value){$('#toolFilter').value='';renderTools();}
  $('#toolSel').value=name;resetPlaygroundForTool();goSection('sec-tools');
  setTimeout(function(){$('#argsBox').focus();},260);
}
$('#paletteBtn').onclick=openPalette;
$('#palette').addEventListener('click',function(ev){if(ev.target===$('#palette'))closePalette();});
$('#paletteInput').oninput=renderPalette;
$('#paletteInput').addEventListener('keydown',function(ev){
  if(ev.key==='Enter'){const first=$('#paletteResults').querySelector('.palette-item');if(first){ev.preventDefault();first.click();}}
});
$('#paletteResults').addEventListener('click',function(ev){
  const b=ev.target.closest('.palette-item');if(!b)return;
  if(b.dataset.palSection){closePalette();goSection(b.dataset.palSection);}
  else if(b.dataset.palTool){closePalette();selectTool(b.dataset.palTool);}
});
document.addEventListener('keydown',function(ev){
  if((ev.ctrlKey||ev.metaKey)&&ev.key&&ev.key.toLowerCase()==='k'){ev.preventDefault();if($('#palette').classList.contains('hidden'))openPalette();else closePalette();return;}
  if(ev.key==='Tab'&&!$('#modal').classList.contains('hidden')){
    const f=modalFocusables();if(f.length){const first=f[0],last=f[f.length-1],act=document.activeElement;if(ev.shiftKey&&(act===first||!$('#modal').contains(act))){ev.preventDefault();last.focus();}else if(!ev.shiftKey&&(act===last||!$('#modal').contains(act))){ev.preventDefault();first.focus();}}
  }
  if(ev.key==='Escape'){if(!$('#palette').classList.contains('hidden')){closePalette();return;}if(!$('#modal').classList.contains('hidden'))closeModal();}
});

/* ---------- Modal features ---------- */
const STATS_COLORS=['#ff6b8a','#4aa3ff','#ffc64b','#4dd0c8','#a78bfa','#fb923c','#34d399','#f472b6','#38bdf8','#facc15','#fb7185','#94a3b8'];
function statsFmt(n){return Number(n||0).toLocaleString('en-US');}
function statsShortName(n){const s=String(n||'');const i=s.indexOf('__');return i>=0?s.slice(i+2):s;}
function statsToolLabels(tools){const counts={};const out={};(tools||[]).forEach(function(t){const key=String(t.tool||t.name||'');const s=statsShortName(key);counts[s]=(counts[s]||0)+1;});(tools||[]).forEach(function(t){const key=String(t.tool||t.name||'');const s=statsShortName(key);out[key]=counts[s]>1?key:s;});return out;}
function statsContrast(hex){const h=String(hex||'').replace('#','');if(h.length<6)return '#fff';const r=parseInt(h.slice(0,2),16),g=parseInt(h.slice(2,4),16),b=parseInt(h.slice(4,6),16);return ((0.299*r+0.587*g+0.114*b)/255)>0.62?'#1f2937':'#ffffff';}
function statsSetupCanvas(canvas,w,h){
  if(!canvas)return null;
  const dpr=Math.max(1,Math.min(2,window.devicePixelRatio||1));
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext('2d');if(!ctx)return null;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  return {ctx,w:w,h:h};
}
function statsGroupTop(items,maxItems){
  const list=(items||[]).filter(function(i){return Number(i.value)>0;}).slice().sort(function(a,b){return Number(b.value)-Number(a.value);});
  const cap=Math.max(3,Number(maxItems)||12);
  const top=list.slice(0,cap).map(function(it,i){return Object.assign({},it,{color:STATS_COLORS[i%STATS_COLORS.length]});});
  if(list.length<=cap)return top;
  const rest=list.slice(cap);
  const sum=rest.reduce(function(s,i){return s+Number(i.value);},0);
  top.push({label:'Other ('+rest.length+' tools)',full:rest.length+' more tools: '+rest.map(function(i){return i.full||i.label;}).join(', '),value:sum,color:'#64748b'});
  return top;
}
function statsLegendHtml(items){
  return '<div class="stats-legend">'+statsGroupTop(items,12).map(function(i){return '<span title="'+esc(i.full||i.label)+'"><i class="stats-swatch" style="background:'+esc(i.color)+'"></i>'+esc(i.label)+'</span>';}).join('')+'</div>';
}
function drawStatsPie(canvas,items){
  const dims=statsSetupCanvas(canvas,460,340);if(!dims)return;
  const ctx=dims.ctx,w=dims.w,h=dims.h;
  const list=statsGroupTop(items||[],12);
  const total=list.reduce(function(s,i){return s+Number(i.value);},0);
  if(!list.length||total<=0){ctx.fillStyle='#8798ad';ctx.font='12px Inter,Segoe UI,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('No data yet',w/2,h/2);return;}
  const cx=w/2,cy=h/2,r=Math.min(w,h)*0.46;
  let a0=-Math.PI/2;
  list.forEach(function(it){
    const frac=Number(it.value)/total;const a1=a0+frac*Math.PI*2;
    ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,r,a0,a1);ctx.closePath();
    ctx.fillStyle=it.color;ctx.fill();ctx.strokeStyle='rgba(10,16,24,.55)';ctx.lineWidth=2;ctx.stroke();
    if(frac>=0.03){
      const mid=(a0+a1)/2;const tx=cx+Math.cos(mid)*r*0.62,ty=cy+Math.sin(mid)*r*0.62;
      ctx.fillStyle=statsContrast(it.color);ctx.font='600 11px Inter,Segoe UI,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(statsFmt(it.value),tx,ty);
    }
    a0=a1;
  });
}
function statsNiceMax(v){v=Number(v)||0;if(v<=0)return 1;const pow=Math.pow(10,Math.floor(Math.log10(v)));const n=v/pow;const step=n<=1?1:n<=2?2:n<=5?5:10;return step*pow;}
function drawStatsBars(canvas,tools){
  const dims=statsSetupCanvas(canvas,1020,320);if(!dims)return;
  const ctx=dims.ctx,w=dims.w,h=dims.h;
  const list=(tools||[]).filter(function(t){return Number(t.calls)>0;}).slice().sort(function(a,b){return Number(b.calls)-Number(a.calls);}).slice(0,24);
  if(!list.length){ctx.fillStyle='#8798ad';ctx.font='12px Inter,Segoe UI,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('No tool calls yet — run tools then Refresh Stats.',w/2,h/2);return;}
  const left=66,right=72,top=26,bottom=82;
  const plotW=w-left-right,plotH=h-top-bottom,baseline=top+plotH;
  const maxIn=statsNiceMax(Math.max.apply(null,list.map(function(t){return Number(t.inputTokens)||0;}).concat([1])));
  const maxOut=statsNiceMax(Math.max.apply(null,list.map(function(t){return Number(t.outputTokens)||0;}).concat([1])));
  ctx.font='10px Inter,Segoe UI,sans-serif';
  for(let i=0;i<=5;i++){
    const y=baseline-plotH*i/5;
    ctx.strokeStyle='rgba(135,152,173,.18)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w-right,y);ctx.stroke();
    ctx.fillStyle='#8798ad';ctx.textAlign='right';ctx.textBaseline='middle';ctx.fillText(statsFmt(Math.round(maxIn*i/5)),left-7,y);
    ctx.textAlign='left';ctx.fillText(statsFmt(Math.round(maxOut*i/5)),w-right+7,y);
  }
  ctx.save();ctx.translate(17,top+plotH/2);ctx.rotate(-Math.PI/2);ctx.fillStyle='#8798ad';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='10.5px Inter,Segoe UI,sans-serif';ctx.fillText('Input Tokens',0,0);ctx.restore();
  ctx.save();ctx.translate(w-14,top+plotH/2);ctx.rotate(Math.PI/2);ctx.fillStyle='#8798ad';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='10.5px Inter,Segoe UI,sans-serif';ctx.fillText('Output Tokens',0,0);ctx.restore();
  const groupW=plotW/list.length;
  list.forEach(function(t,i){
    const cx=left+groupW*(i+0.5);
    const bw=Math.min(30,Math.max(7,groupW*0.27));
    const gap=Math.min(8,Math.max(3,groupW*0.07));
    const total=bw*2+gap;const x0=cx-total/2;
    function bar(x,val,maxv,color){
      const v=Number(val)||0;const bh=maxv>0?plotH*(v/maxv):0;if(bh<=0)return;
      ctx.fillStyle=color;ctx.fillRect(x,baseline-bh,bw,bh);
      ctx.font='600 9.5px Inter,Segoe UI,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      if(bh>=16){ctx.fillStyle='#ffffff';ctx.fillText(statsFmt(v),x+bw/2,baseline-bh/2);}
      else{ctx.fillStyle='#8798ad';ctx.fillText(statsFmt(v),x+bw/2,baseline-bh-7);}
    }
    bar(x0,Math.round(t.inputTokens||0),maxIn,'#ff9db8');
    bar(x0+bw+gap,Math.round(t.outputTokens||0),maxOut,'#ff5b73');
    const label=t.label||statsShortName(t.tool||t.name||'');
    ctx.fillStyle='#8798ad';ctx.font='10.5px Inter,Segoe UI,sans-serif';
    if(groupW<82){ctx.save();ctx.translate(cx,baseline+14);ctx.rotate(-Math.PI/6);ctx.textAlign='right';ctx.textBaseline='alphabetic';ctx.fillText(label,0,0);ctx.restore();}
    else{ctx.textAlign='center';ctx.textBaseline='alphabetic';ctx.fillText(label,cx,baseline+20);}
  });
}
function buildStatsHtml(tokens,adv,prefix){
  prefix=prefix||'';
  const allTools=(tokens.tools||[]).map(function(t,i){return Object.assign({},t,{color:STATS_COLORS[i%STATS_COLORS.length]});});
  const labels=statsToolLabels(allTools);
  const callsItems=allTools.filter(function(t){return Number(t.calls)>0;}).map(function(t){return {label:labels[t.tool]||statsShortName(t.tool),full:t.tool,value:t.calls,color:t.color};});
  const inItems=allTools.filter(function(t){return Number(t.inputTokens)>0;}).map(function(t){return {label:labels[t.tool]||statsShortName(t.tool),full:t.tool,value:t.inputTokens,color:t.color};});
  const outItems=allTools.filter(function(t){return Number(t.outputTokens)>0;}).map(function(t){return {label:labels[t.tool]||statsShortName(t.tool),full:t.tool,value:t.outputTokens,color:t.color};});
  const metrics=[
    ['Tool Calls',tokens.totalCalls],
    ['Input Tokens',tokens.inputTokens],
    ['Output Tokens',tokens.outputTokens],
    ['Total Tokens',tokens.totalTokens],
  ];
  const rows=[
    ['Version',adv.version],
    ['Server uptime',adv.server.uptimeSec+'s · calls '+adv.server.calls+' · errors '+adv.server.errors+' · success '+adv.server.successRate+'%'],
    ['Process',adv.process.node+' · '+adv.process.platform+'/'+adv.process.arch+' · RSS '+Math.round(adv.process.rssBytes/1048576)+' MB · heap '+Math.round(adv.process.heapUsedBytes/1048576)+' MB'],
    ['Project',adv.project.active+' — '+adv.project.path+' · registered '+adv.project.registeredProjects],
    ['Adapters',adv.adapters.total+' total · '+adv.adapters.ready+' ready · '+adv.adapters.disabled+' disabled · '+adv.adapters.error+' error'],
    ['Tools',adv.tools.total+' total · '+adv.tools.enabled+' enabled · '+adv.tools.disabledByConfig+' disabled by config · '+adv.tools.disabledByMode+' disabled by mode'],
    ['Mode / Context',adv.modes.active+' · '+adv.context],
    ['Language servers',(adv.languageServers||[]).join(', ')],
    ['Memory / Resources / Prompts',adv.memory.notes+' memories · '+adv.resources+' resources · '+adv.prompts+' prompts'],
    ['Audit / Policy',adv.audit.recentEntries+' recent entries · policy '+(adv.policy&&adv.policy.default)+' · '+((adv.policy&&adv.policy.perToolRules)||0)+' per-tool rules'],
    ['Secrets files',(adv.secrets&&adv.secrets.files)||0],
  ];
  const estimatorNote='Token count estimator: '+esc(tokens.estimator||'CHAR_COUNT')+' (ceil(chars / '+(tokens.charsPerToken||4)+')) · source: '+esc(tokens.source||'audit')+(tokens.since?' · since '+esc(String(tokens.since).replace('T',' ').slice(0,19)):'');
  return '<div class="stats-panel">'
    +'<div class="stats-actions"><button type="button" id="'+prefix+'advRefreshBtn">Refresh Stats</button><button type="button" id="'+prefix+'advClearBtn">Clear Stats</button></div>'
    +'<div class="stats-metric-wrap"><table class="stats-metric"><thead><tr><th>Metric</th><th style="text-align:right">Total</th></tr></thead><tbody>'
    +metrics.map(function(r){return '<tr><td>'+esc(r[0])+'</td><td>'+esc(statsFmt(r[1]))+'</td></tr>';}).join('')
    +'</tbody></table></div>'
    +'<div class="stats-estimator" title="Tokens are estimated from character counts (characters / 4)">'+estimatorNote+'</div>'
    +'<div class="stats-pies">'
    +'<div class="stats-chart"><h4>Tool Calls</h4>'+statsLegendHtml(callsItems)+'<canvas id="'+prefix+'advPieCalls" class="stats-canvas" width="460" height="340"></canvas></div>'
    +'<div class="stats-chart"><h4>Input Tokens</h4>'+statsLegendHtml(inItems)+'<canvas id="'+prefix+'advPieInput" class="stats-canvas" width="460" height="340"></canvas></div>'
    +'<div class="stats-chart"><h4>Output Tokens</h4>'+statsLegendHtml(outItems)+'<canvas id="'+prefix+'advPieOutput" class="stats-canvas" width="460" height="340"></canvas></div>'
    +'</div>'
    +'<div class="stats-chart"><h4>Input vs Output Tokens</h4><div class="stats-legend"><span><i class="stats-swatch" style="background:#ff9db8"></i>Input Tokens</span><span><i class="stats-swatch" style="background:#ff5b73"></i>Output Tokens</span></div><canvas id="'+prefix+'advBarChart" class="stats-canvas" width="1020" height="380"></canvas></div>'
    +'<details class="stats-more"><summary>Marina runtime details</summary><div class="table-wrap"><table class="kv">'+rows.map(function(r){return '<tr><th>'+esc(r[0])+'</th><td>'+esc(r[1]==null?'':String(r[1]))+'</td></tr>';}).join('')+'</table></div><div class="out-head" style="margin-top:12px"><span class="out-title">Raw JSON</span><button class="btn-xs" id="'+prefix+'copyAdvBtn" type="button">Copy JSON</button></div><pre id="'+prefix+'advRaw">'+esc(JSON.stringify(adv,null,2))+'</pre></details>'
    +'</div>';
}
function bindStatsView(tokens,prefix){
  prefix=prefix||'';
  const q=function(id){return prefix?document.getElementById(prefix+id):$('#'+id);};
  const allTools=(tokens.tools||[]).map(function(t,i){return Object.assign({},t,{color:STATS_COLORS[i%STATS_COLORS.length]});});
  const labels=statsToolLabels(allTools);
  allTools.forEach(function(t){t.label=labels[t.tool]||statsShortName(t.tool);});
  drawStatsPie(q('advPieCalls'),allTools.filter(function(t){return Number(t.calls)>0;}).map(function(t){return {label:t.label,value:t.calls,color:t.color};}));
  drawStatsPie(q('advPieInput'),allTools.filter(function(t){return Number(t.inputTokens)>0;}).map(function(t){return {label:t.label,value:t.inputTokens,color:t.color};}));
  drawStatsPie(q('advPieOutput'),allTools.filter(function(t){return Number(t.outputTokens)>0;}).map(function(t){return {label:t.label,value:t.outputTokens,color:t.color};}));
  drawStatsBars(q('advBarChart'),allTools);
  const cb=q('copyAdvBtn');if(cb)cb.onclick=function(){const raw=q('advRaw');if(raw)copyText(raw.textContent,'Advanced stats copied');};
}
async function openAdvancedStats(keepOpen){
  try{
    const results=await Promise.all([j('/api/stats/tokens'),j('/api/stats/advanced')]);
    const tokens=results[0],adv=results[1];
    const html=buildStatsHtml(tokens,adv);
    if(keepOpen)$('#modalBody').innerHTML=html;
    else openModal('Advanced Stats',html);
    bindStatsView(tokens);
    $('#advRefreshBtn').onclick=function(){openAdvancedStats(true);};
    $('#advClearBtn').onclick=async function(){
      try{await j('/api/stats/tokens/clear',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});toast('Statistics cleared','ok');await openAdvancedStats(true);}
      catch(e){toast('Clear failed: '+e.message,'bad');}
    };
  }catch(e){if(keepOpen)$('#modalBody').innerHTML='<pre>Failed: '+esc(e.message)+'</pre>';else openModal('Advanced Stats','<pre>Failed: '+esc(e.message)+'</pre>');}
}
async function loadAdvancedStatsSection(){
  const host=$('#advStatsBody');if(!host)return;
  try{
    const results=await Promise.all([j('/api/stats/tokens'),j('/api/stats/advanced')]);
    const tokens=results[0],adv=results[1];
    host.innerHTML=buildStatsHtml(tokens,adv,'sec');
    bindStatsView(tokens,'sec');
    const rb=$('#secadvRefreshBtn');if(rb)rb.onclick=function(){loadAdvancedStatsSection();};
    const cb=$('#secadvClearBtn');if(cb)cb.onclick=async function(){try{await j('/api/stats/tokens/clear',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});toast('Statistics cleared','ok');await loadAdvancedStatsSection();}catch(e){toast('Clear failed: '+e.message,'bad');}};
  }catch(e){host.innerHTML='<pre>Failed: '+esc(e.message)+'</pre>';}
}
$('#advStatsBtn').onclick=function(){goSection('sec-advanced-stats');};
$('#guideBtn').onclick=async function(){
  try{const d=await j('/api/config/guide');openModal('Configuration Guide','<pre style="max-height:70vh">'+esc(d.guide)+'</pre>');}
  catch(e){openModal('Configuration Guide','<pre>Failed: '+esc(e.message)+'</pre>');}
};
$('#editGlobalBtn').onclick=async function(){
  try{const d=await j('/api/config/global');
    openModal('Edit Global Marina Config','<div class="muted" style="margin-bottom:8px">'+esc(d.path)+(d.exists?'':' (new file — will be created)')+'</div><textarea id="globalCfgBox" spellcheck="false" style="min-height:340px;width:100%"></textarea><div class="row" style="margin-top:8px"><button id="globalCfgSave" type="button">Save global config</button><span class="muted" id="globalCfgMsg"></span></div>');
    $('#globalCfgBox').value=JSON.stringify(d.config||{},null,2);
    $('#globalCfgSave').onclick=async function(){
      let cfg;try{cfg=JSON.parse($('#globalCfgBox').value||'{}');}catch(e){$('#globalCfgMsg').textContent='Invalid JSON: '+e.message;return;}
      try{const r=await j('/api/config/global',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({config:cfg})});
        $('#globalCfgMsg').textContent=r.applied?'Saved and applied.':('Saved — '+(r.note||'restart or switch projects to use the global config.'));
        if(r.applied)toast('Global config saved and applied','ok');else toast('Global config saved','ok');
        if(r.config)$('#globalCfgBox').value=JSON.stringify(r.config,null,2);
        loadConfigView();loadStatus();
      }catch(e){$('#globalCfgMsg').textContent='Save failed: '+e.message;}
    };
  }catch(e){openModal('Edit Global Marina Config','<pre>Load failed: '+esc(e.message)+'</pre>');}
};
$('#changeProjBtn').onclick=async function(){
  try{const d=await j('/api/projects');
    const opts=(d.projects||[]).map(function(p){return '<option value="'+esc(p.path)+'">'+esc(p.name)+' — '+esc(p.path)+(p.active?' (active)':'')+'</option>';}).join('');
    openModal('Change Project','<div class="muted" style="margin-bottom:10px">Active: '+esc(d.active||'')+'</div><div class="row" style="margin-bottom:10px"><select id="modalProjSel" style="min-width:360px;flex:1">'+(opts||'<option value="">(no registered projects)</option>')+'</select><button id="modalProjUse" type="button">Use selected</button></div><div class="row"><input id="modalProjPath" placeholder="or folder path…" style="min-width:360px;flex:1" aria-label="Project folder path"><button id="modalProjGo" type="button">Switch to path</button></div><div class="muted" id="modalProjMsg" style="margin-top:10px"></div>');
    function go(key){$('#modalProjMsg').textContent='Switching…';return j('/api/projects/switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:key})}).then(function(r){$('#modalProjMsg').textContent='Switched';closeModal();refresh();$('#cfgMsg').textContent='Project switched to '+(r.active||key);toast('Project switched','ok');}).catch(function(e){$('#modalProjMsg').textContent='Switch failed: '+e.message;});}
    $('#modalProjUse').onclick=function(){const v=$('#modalProjSel').value;if(!v){$('#modalProjMsg').textContent='Select a project first';return;}go(v);};
    $('#modalProjGo').onclick=function(){const v=($('#modalProjPath').value||'').trim();if(!v){$('#modalProjMsg').textContent='Enter a folder path';return;}go(v);};
  }catch(e){openModal('Change Project','<pre>Load failed: '+esc(e.message)+'</pre>');}
};
$('#deleteProjBtn').onclick=async function(){
  try{const d=await j('/api/projects');const active=(d.projects||[]).find(function(p){return p.active;});
    if(!active){$('#cfgMsg').textContent='Active project is not in the registry';return;}
    $('#cfgMsg').textContent='The active project cannot be removed. Switch to another project first, then remove "'+active.name+'" under Registered projects.';toast('Switch to another project before removing this one','warn');
  }catch(e){$('#cfgMsg').textContent='Delete failed: '+e.message;}
};
$('#shutdownBtn').onclick=async function(){
  if(!await uiConfirm('Shut down the Marina dashboard server and all adapter processes?'))return;
  try{await j('/api/shutdown',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:true})});}catch(e){}
  SERVER_STOPPED=true; if(USAGE_TIMER){try{clearInterval(USAGE_TIMER);}catch(_){} USAGE_TIMER=null;}
  document.body.innerHTML='<main style="padding:60px 24px;text-align:center;font-family:system-ui,sans-serif"><h2>Marina server stopped</h2><p style="color:#64748b">Shutdown complete. You can close this window and restart with marina start.</p></main>';
};
function openAddLanguageModal(){
  const d=LAST_STATUS||{};const cc=d.currentConfig||{};const proj=cc.activeProject||{};
  const projName=proj.name||pathBasename(d.projectDir||'')||'(active project)';
  const targetLabel=cc.configPath?cc.configPath:'(in-memory defaults — no config file to write)';
  const targetKind=cc.configPath&&d.globalConfigPath&&String(cc.configPath).toLowerCase()===String(d.globalConfigPath).toLowerCase()?'global':(cc.configPath?'project':'memory');
  const suggestions=['c','cpp','csharp','clojure','dart','dockerfile','elixir','go','graphql','java','kotlin','lua','makefile','php','powershell','python','ruby','rust','scala','sql','swift','terraform','typescript','zig'];
  const current=(cc.languageServers||[]).map(function(x){return String(x).toLowerCase();});
  const remaining=suggestions.filter(function(s){return !current.includes(s.toLowerCase());});
  const opts=remaining.map(function(s){return '<option value="'+esc(s)+'">'+esc(s)+'</option>';}).join('');
  const html='<div class="muted" style="margin-bottom:4px">Adding a language server reference to Marina config of project <b>'+esc(projName)+'</b>.</div>'
    +'<div class="muted" style="margin-bottom:10px">Target config ('+esc(targetKind)+'): <code>'+esc(targetLabel)+'</code></div>'
    +'<label class="field-label" for="langNameInput">Language server / language</label>'
    +'<div class="row" style="margin-bottom:8px"><select id="langNameInput" style="min-width:260px;flex:1">'+(opts||'<option value="">(all common languages already configured)</option>')+'</select><button id="langSubmit" type="button"'+(remaining.length?'':' disabled')+'>Add Language Server</button><button id="langAutoSyncLsp" type="button" class="btn-xs" title="Auto-detect project languages and matching LSP servers (enables the own lsp adapter; servers start lazily, no downloads)">Automatically Sync (LSP)</button><button id="langLspManage" type="button" class="btn-xs" title="View/install LSP language servers">LSP Servers</button><span class="muted" id="langAddMsg"></span></div>'
    +'<label class="small muted" style="display:flex;align-items:center;gap:7px;margin-bottom:9px"><input type="checkbox" id="langAutoInstallLsp" checked> <span><b>Auto-install matching LSP server</b> when adding/syncing (managed folder <code>$MARINA_HOME/lsp-servers</code>; providers: npm/go/rustup/pip/gem/cargo/dotnet/composer + official release assets; never global/admin; remaining system/SDK servers show manual guides)</span></label>'
    +'<div class="env-format-box"><b>What happens when you add it?</b><br>It is saved to <code>languageServers</code> as a <b>reference hint for agents</b> and appears in the Language Servers chips and exported config. Marina also auto-detects languages from active project file types (toggle <b>Auto</b> / <b>Sync detected</b>), excluding any names you remove explicitly. <b>No dependencies are downloaded and no external language server is started</b> by this action. Marina\'s built-in analyzers work immediately. <b>Automatically Sync (LSP)</b> adds all detected project languages, enables the own <code>lsp</code> adapter and reports matching LSP servers (available/missing) — the 55 <code>lsp_*</code> tools start available servers lazily on query, preview refactors by default, and only edit files when explicitly asked with <code>apply:true</code>. When <b>Auto-install matching LSP server</b> is checked, missing servers with supported providers (npm/go/rustup/pip/gem/cargo/dotnet/composer + official release assets) are installed into <code>$MARINA_HOME/lsp-servers</code> automatically (no global/admin installs); manual/system servers return guides. When unchecked, nothing is downloaded.</div>';
  openModal('Add Language Server',html);
  $('#langNameInput').focus();
  $('#langNameInput').addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();$('#langSubmit').click();}});
  $('#langLspManage').onclick=function(){openLspServersModal();};
  $('#langAutoSyncLsp').onclick=async function(){
    const btn=this;btn.disabled=true;$('#langAddMsg').textContent='Auto-syncing detected languages + LSP…';
    try{
      const autoInstall=!!($('#langAutoInstallLsp')&&$('#langAutoInstallLsp').checked);
      if(autoInstall)$('#langAddMsg').textContent='Auto-syncing + installing missing LSP servers (may take a minute)…';
      const r=await j('/api/lsp/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({autoInstall})});
      const added=r.added||[];const matched=(r.lsp&&r.lsp.matched)||[];const avail=matched.filter(function(m){return m.available;});const missing=matched.filter(function(m){return !m.available;});
      const inst=r.install?(' · installed: '+(r.install.installed||[]).map(function(x){return x.server;}).join(', ')||'none')+(r.install.failed&&r.install.failed.length?' · failed: '+r.install.failed.map(function(x){return x.server;}).join(', '):''):'';
      const summary='Auto-synced '+(added.length?('+'+added.length+' language'+(added.length===1?'':'s')):'languages')+' ('+(r.languageServers||[]).length+' total) · LSP '+avail.length+' available'+(avail.length?': '+avail.map(function(m){return m.server;}).join(', '):'')+(missing.length?' · missing: '+missing.map(function(m){return m.server;}).join(', '):'')+inst;
      $('#langAddMsg').textContent=summary;
      $('#cfgMsg').textContent=summary;
      toast('Auto-sync (LSP): '+avail.length+' available'+(missing.length?' / '+missing.length+' missing':'')+(r.install&&r.install.installed&&r.install.installed.length?' · installed '+r.install.installed.length:''),'ok');
      await loadStatus();await loadConfigView();closeModal();
    }catch(e){$('#langAddMsg').textContent='Auto-sync failed: '+e.message;btn.disabled=false;}
  };
  $('#langSubmit').onclick=async function(){
    const name=($('#langNameInput').value||'').trim();
    if(!name){$('#langAddMsg').textContent='Select a language first';return;}
    $('#langSubmit').disabled=true;$('#langAddMsg').textContent='Saving language reference…';
    try{
      const r=await j('/api/language/add',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name})});
      if(r.added===false){$('#langAddMsg').textContent='Language "'+name+'" is already configured.';$('#langSubmit').disabled=false;return;}
      let lspNote='';
      const autoInstall=!!($('#langAutoInstallLsp')&&$('#langAutoInstallLsp').checked);
      if(autoInstall){
        $('#langAddMsg').textContent='Installing matching LSP server (managed folder)…';
        try{const ir=await j('/api/lsp/install',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({language:name})});const done=(ir.installed||[]).map(function(x){return x.server;});const fail=(ir.failed||[]).map(function(x){return x.server;});const manual=(ir.manual||[]).map(function(x){return x.server;});const already=(ir.alreadyAvailable||[]).map(function(x){return x.server;});if(ir.error)lspNote=' · LSP: '+ir.error;else lspNote=' · LSP '+(done.length?'installed: '+done.join(', '):'')+(already.length?' · already: '+already.join(', '):'')+(fail.length?' · failed: '+fail.join(', '):'')+(manual.length?' · manual: '+manual.join(', '):'');}catch(ie){lspNote=' · LSP install failed: '+ie.message;}
      }
      await loadStatus();await loadConfigView();if(typeof loadLspPage==='function')await loadLspPage();
      const where=r.target==='global'?'global config':(r.target==='project'?'project config':'Marina config');
      const baseMsg='Added '+((r.language)||name)+' to '+where+(r.persisted?'':' (in-memory only)')+' as agent reference'+lspNote;
      $('#cfgMsg').textContent=baseMsg;
      toast('Added language reference: '+(r.language||name),'ok');
      closeModal();
    }catch(e){$('#langAddMsg').textContent='Add failed: '+e.message;$('#langSubmit').disabled=false;}
  };
}
let LANG_SHOW_ALL=false;
let LAST_LANGUAGE_SERVERS=[];
function displayLanguages(list){
  const seen=new Set();const out=[];
  for(const raw of (Array.isArray(list)?list:[])){
    const value=String(raw==null?'':raw).trim();if(!value)continue;
    const key=value.toLowerCase();if(seen.has(key))continue;
    seen.add(key);out.push(value);
  }
  out.sort(function(a,b){return a.toLowerCase().localeCompare(b.toLowerCase());});
  return out;
}
function renderLanguageChips(langs){
  const all=displayLanguages(langs);
  LAST_LANGUAGE_SERVERS=all;
  const box=$('#cfgLangs');if(!box)return;
  const countEl=$('#langCount');if(countEl)countEl.textContent=all.length?('('+all.length+')'):'';
  if(!all.length){box.innerHTML='<span class="muted">none</span>';return;}
  const LIMIT=10;
  const shown=LANG_SHOW_ALL?all:all.slice(0,LIMIT);
  let html=shown.map(function(l){return '<span class="chip" title="Language server reference: '+esc(l)+'">'+esc(l)+'<button type="button" data-act="lang-remove" data-lang="'+esc(l)+'" title="Remove language server '+esc(l)+'" aria-label="Remove '+esc(l)+'">×</button></span>';}).join('');
  const hidden=all.length-shown.length;
  if(hidden>0)html+='<button type="button" class="btn-xs chip-more" data-lang-more="1" title="Show all '+all.length+' language references">+' + hidden + ' more</button>';
  else if(all.length>LIMIT)html+='<button type="button" class="btn-xs chip-more" data-lang-more="0" title="Collapse language references">Show less</button>';
  box.innerHTML=html;
}
let LSP_CATALOG_STATUS=null;
function lspInstallerLabel(s){
  const inst=s.installer||{};
  if(inst.supported){if(inst.kind==='npm')return 'npm: '+(inst.packages||[]).join(', ');if(inst.kind==='go')return 'go install '+inst.package;if(inst.kind==='rustup')return 'rustup component add '+((inst.args||[]).join(' ')||'rust-analyzer');if(inst.kind==='release')return 'release: '+(inst.bin||'binary')+(inst.version?' '+inst.version:'');if(inst.kind==='composer')return 'composer: '+(inst.package||(inst.packages||[]).join(', '));return inst.kind+': '+((inst.packages||[]).join(', ')||inst.package||'');}
  return inst.hint||s.installHint||'manual install';
}
function lspManualRunButtonHtml(sv){
  const mr=sv&&sv.manualRun;
  if(!mr||!mr.command)return '';
  const osLabel={windows:'Windows',macos:'macOS',linux:'Linux'}[mr.os]||mr.os;
  return '<button type="button" class="btn-xs lsp-manual-run-btn" data-lsp-manual-run="'+esc(sv.id)+'" data-lsp-manual-os="'+esc(mr.os)+'" data-lsp-manual-index="'+esc(mr.index)+'" title="'+esc('Run on '+osLabel+': '+mr.command)+'" aria-label="'+esc('Run on '+osLabel+' for '+sv.id)+'" style="min-width:64px">Run</button>';
}
function lspRowActionsHtml(sv){
  const canInstall=!!(sv.installer&&sv.installer.supported);
  const infoBtn='<button type="button" class="info-btn" data-lsp-guide="'+esc(sv.id)+'" title="Server info &amp; install: '+esc(sv.name||sv.id)+'" aria-label="Server info and installation instructions for '+esc(sv.name||sv.id)+'">i</button>';
  if(canInstall){
    return '<div class="row-actions nowrap"><button type="button" class="btn-xs" style="min-width:64px" data-lsp-install="'+esc(sv.id)+'"'+(sv.available?' data-lsp-force="1"':'')+'>'+(sv.available?'Reinstall':'Install')+'</button>'+infoBtn+'</div>';
  }
  return '<div class="row-actions nowrap">'+lspManualRunButtonHtml(sv).trim()+infoBtn+'</div><div class="muted small" style="margin-top:2px">manual</div>';
}
function lspServerRowsHtml(servers){
  return (servers||[]).map(function(sv){
    const canInstall=!!(sv.installer&&sv.installer.supported);
    const state=sv.available?(sv.state==='running'||sv.state==='ready'?'running':(sv.state||'available')):(sv.enabled?'missing':'disabled');
    const badge=sv.available?'<span class="badge ok">available</span>':'<span class="badge warn">missing</span>';
    const extra=sv.available&&sv.managed?' <span class="badge">managed</span>':'';
    const path=sv.available?(sv.binary||''):lspInstallerLabel(sv);
    return '<tr><td><b>'+esc(sv.id)+'</b><div class="muted small">'+esc(sv.name||'')+'</div></td>'
      +'<td class="muted small">'+esc((sv.languages||[]).join(', '))+'</td>'
      +'<td>'+badge+extra+'<div class="muted small">'+esc(state)+(sv.pid?' · pid '+esc(sv.pid):'')+'</div></td>'
      +'<td class="muted small mono" style="word-break:break-word;max-width:300px">'+esc(path)+'</td>'
      +'<td class="nowrap">'+lspRowActionsHtml(sv)+'</td></tr>';
  }).join('')||'<tr><td colspan="5" class="muted">No LSP servers cataloged</td></tr>';
}
function renderLspServerRows(msg,result){
  const st=LSP_CATALOG_STATUS||{};
  const servers=st.servers||[];
  const list=$('#lspSrvList');if(!list)return;
  list.innerHTML=lspServerRowsHtml(servers);
  const msgEl=$('#lspSrvMsg');if(msgEl&&msg)msgEl.textContent=msg;
  const allBtn=$('#lspInstallAll');if(allBtn)allBtn.disabled=!servers.some(function(sv){return !sv.available&&sv.installer&&sv.installer.supported;});
  const rootEl=$('#lspSrvRoot');if(rootEl&&st.managedRoot)rootEl.textContent=st.managedRoot;
}
async function refreshLspCatalogModal(force){
  try{
    LSP_CATALOG_STATUS=await j('/api/lsp/status'+(force?'?refresh=1':''));
    const osLabel=({windows:'Windows',macos:'macOS',linux:'Linux'})[LSP_CATALOG_STATUS.currentOs]||LSP_CATALOG_STATUS.currentOs||'';
    renderLspServerRows((osLabel?'Detected OS: '+osLabel+' · ':'')+(LSP_CATALOG_STATUS.ok?'Click Install to download a server into the Marina-managed folder (no admin/global install). Nothing downloads until you click.':'LSP adapter not enabled.'));
  }catch(e){const m=$('#lspSrvMsg');if(m)m.textContent='Status failed: '+e.message;}
}
async function installLspServers(body,btn){
  const msgEl=$('#lspSrvMsg');const allBtn=$('#lspInstallAll');
  if(btn)btn.disabled=true;if(allBtn)allBtn.disabled=true;
  if(msgEl)msgEl.textContent='Installing LSP server(s) into Marina-managed folder… (this may take a minute)';
  try{
    const r=await j('/api/lsp/install',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(r.lsp)LSP_CATALOG_STATUS=r.lsp;else LSP_CATALOG_STATUS=await j('/api/lsp/status');
    const installed=(r.installed||[]).map(function(x){return x.server;});
    const failed=(r.failed||[]).map(function(x){return x.server+': '+(x.error||'failed');});
    const manual=(r.manual||[]).map(function(x){return x.server;});
    let text='';
    if(r.error){text='Install failed: '+r.error;}
    else if(r.dryRun){text='Dry run: '+(r.plan&&r.plan.npm&&r.plan.npm.packages.length?'npm '+r.plan.npm.packages.join(', '):'')+(r.plan&&r.plan.go&&r.plan.go.packages.length?' · go '+r.plan.go.packages.join(', '):'');}
    else{
      text=(installed.length?'Installed: '+installed.join(', '):'Nothing installed')+(failed.length?' · Failed: '+failed.join(' | '):'')+(manual.length?' · Manual/system: '+manual.join(', '):'');
      toast(installed.length?'Installed LSP: '+installed.join(', '):(failed.length?'LSP install failed':'No LSP changes'),failed.length?'bad':'ok');
    }
    renderLspServerRows(text);
    await loadStatus();await loadConfigView();
    if(!failed.length&&!r.error&&installed.length)await refreshLspCatalogModal();
  }catch(e){
    if(msgEl)msgEl.textContent='Install failed: '+e.message;
    toast('LSP install failed: '+e.message,'bad');
    if(btn)btn.disabled=false;if(allBtn)allBtn.disabled=false;
  }
}
function lspManualGuideText(sv, guide){
  const inst=sv.installer||{};const g=guide||inst.guide||{};const lines=[];
  lines.push(g.summary||inst.hint||sv.installHint||'Install this language server manually and ensure its command is on PATH.');
  lines.push('');
  function section(title,arr){if(Array.isArray(arr)&&arr.length){lines.push(title+':');for(const c of arr)lines.push('  '+c);lines.push('');}}
  section('Windows',g.windows);section('macOS',g.macos);section('Linux',g.linux);
  if(Array.isArray(g.notes)&&g.notes.length){lines.push('Notes:');for(const n of g.notes)lines.push('  - '+n);lines.push('');}
  if(Array.isArray(g.links)&&g.links.length){lines.push('Links:');for(const l of g.links)lines.push('  '+l);lines.push('');}
  lines.push('After installing, click Refresh in LSP servers.');
  lines.push('Optional override: adapters.lsp.servers.'+sv.id+'.command / .args in marina.config.json.');
  return lines.join(String.fromCharCode(10));
}
function lspOsBlockHtml(sv, guide, commands, os, detected, osLabel){
  const arr=(commands&&Array.isArray(commands[os]))?commands[os]:((guide&&Array.isArray(guide[os]))?guide[os]:[]).map(function(c,i){return {index:i,command:c,runnable:false};});
  const isCurrent=os===detected;
  let rows='';
  for(const entry of arr){
    if(entry.runnable){
      const managedCmd='marina lsp install '+sv.id;
      const alreadyInstalled=entry.command===managedCmd&&sv.available===true;
      const disabled=!isCurrent||alreadyInstalled;
      const label=alreadyInstalled?'Installed':'Run';
      let title;
      if(alreadyInstalled)title='Already installed and available'+(sv.managed?' in the Marina-managed folder':'');
      else title=isCurrent?('Run this command from Marina on '+osLabel):('Detected OS is '+detected+' - this command is for '+osLabel);
      rows+='<div class="lsp-cmd-row" style="display:flex;gap:8px;align-items:flex-start;margin:5px 0"><code class="mono small" style="flex:1;word-break:break-word">'+esc(entry.command)+'</code><button type="button" class="btn-xs lsp-run-btn'+(alreadyInstalled?' lsp-run-done':'')+'" data-lsp-run-server="'+esc(sv.id)+'" data-lsp-run-os="'+esc(os)+'" data-lsp-run-index="'+esc(entry.index)+'"'+(disabled?' disabled':'')+' title="'+esc(title)+'">'+label+'</button></div>';
    }else{
      rows+='<div class="muted small" style="margin:5px 0">'+esc(entry.command)+'</div>';
    }
  }
  if(!rows)rows='<div class="muted small">No commands for this OS.</div>';
  return '<div class="lsp-os-block" style="margin-top:10px"><div class="out-head" style="margin-bottom:2px"><span class="out-title">'+esc(osLabel)+(isCurrent?' <span class="badge ok">detected OS</span>':'')+'</span></div>'+rows+'</div>';
}
function openLspInfoModal(sv, guide, extraInfo, commands, currentOs, rawText, inst, title, subtitle){
  const detected=currentOs||'windows';
  const osLabels={windows:'Windows',macos:'macOS',linux:'Linux'};
  const nl=String.fromCharCode(10);
  let html='<div class="stats-panel">';
  html+='<div class="muted small mono" style="word-break:break-all">'+esc(subtitle||'')+'</div>';
  html+='<div class="out-head" style="margin-top:6px"><span class="out-title">Server info &amp; install</span><button class="btn-xs" type="button" id="previewCopyBtn">Copy instructions</button></div>';
  html+='<div class="muted small" style="margin:4px 0 8px">Detected OS: <b>'+esc(osLabels[detected]||detected)+'</b> · Run buttons execute curated guide commands from Marina (work dir <code>$MARINA_HOME/lsp-install-work</code>); commands for other OSes stay disabled.</div>';
  const ins=extraInfo&&extraInfo.install?extraInfo.install:null;
  if(ins){
    const parts=['Installer: '+ins.kind];
    if(ins.version)parts.push('version '+ins.version);
    if(ins.bin)parts.push('binary '+ins.bin);
    const pkgs=[].concat(ins.packages||[],ins.package?[ins.package]:[]);
    if(pkgs.length)parts.push('packages '+pkgs.join(', '));
    if(ins.requires&&ins.requires.length)parts.push('requires '+ins.requires.join(', '));
    if(ins.kind==='manual')parts.push('no automatic installer (manual/system server)');
    html+='<div class="small mono" style="margin-bottom:6px">'+esc(parts.join(' · '))+'</div>';
  }
  if(guide&&guide.summary)html+='<div class="small" style="margin-bottom:8px">'+esc(guide.summary)+'</div>';
  html+='<div id="lspInfoGuide">';
  html+=lspOsBlockHtml(sv, guide, commands, 'windows', detected, osLabels.windows);
  html+=lspOsBlockHtml(sv, guide, commands, 'macos', detected, osLabels.macos);
  html+=lspOsBlockHtml(sv, guide, commands, 'linux', detected, osLabels.linux);
  if(guide&&Array.isArray(guide.notes)&&guide.notes.length){
    html+='<div class="small" style="margin-top:10px"><b>Notes</b><ul style="margin:4px 0 0 18px">'+guide.notes.map(function(n){return '<li>'+esc(n)+'</li>';}).join('')+'</ul></div>';
  }
  if(guide&&Array.isArray(guide.links)&&guide.links.length){
    html+='<div class="small" style="margin-top:10px"><b>Links</b><ul style="margin:4px 0 0 18px">'+guide.links.map(function(l){return '<li><code class="mono">'+esc(l)+'</code></li>';}).join('')+'</ul></div>';
  }
  html+='<div class="muted small" style="margin-top:10px">After installing, click Refresh in LSP servers.</div>';
  html+='<div class="muted small">Optional override: adapters.lsp.servers.'+esc(sv.id)+'.command / .args in marina.config.json.</div>';
  html+='</div>';
  html+='<div id="lspRunStatus" class="muted small" role="status" style="margin-top:10px"></div>';
  html+='<pre id="lspRunOutput" class="mono small hidden" style="white-space:pre-wrap;max-height:220px;overflow:auto;margin-top:6px"></pre>';
  html+='<pre id="previewText" style="display:none">'+esc(rawText||'')+'</pre>';
  if(extraInfo){
    html+='<details class="panel" style="margin-top:10px"><summary style="cursor:pointer;font-weight:600">Default settings / initializationOptions</summary><pre id="lspInfoSettings" class="mono small" style="white-space:pre-wrap;margin-top:8px">'+esc('Default language settings: '+JSON.stringify(extraInfo.settings||{},null,2)+nl+'Default initializationOptions: '+JSON.stringify(extraInfo.initOptions||{},null,2))+'</pre></details>';
  }
  html+='</div>';
  openModal(title,html);
  const cb=$('#previewCopyBtn');if(cb)cb.onclick=function(){copyText(rawText||'',title+' copied');};
  const guideEl=$('#lspInfoGuide');
  if(guideEl)guideEl.addEventListener('click',function(ev){
    const b=ev.target.closest('button[data-lsp-run-server]');if(!b||b.disabled)return;
    runLspGuideCommand(b);
  });
}
async function runLspGuideCommand(btn){
  const server=btn.dataset.lspRunServer;const os=btn.dataset.lspRunOs;const index=Number(btn.dataset.lspRunIndex);
  const status=$('#lspRunStatus');const out=$('#lspRunOutput');
  const oldText=btn.textContent;let keepDisabled=false;
  btn.disabled=true;btn.textContent='Running…';
  if(status)status.textContent='Running command from Marina…';
  if(out){out.classList.add('hidden');out.textContent='';}
  try{
    const r=await j('/api/lsp/run-command',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({server:server,os:os,index:index,confirm:true})});
    const ok=r.ok===true;
    const installedNow=r.mode==='managed'&&ok&&((r.installed||[]).includes(server)||(r.alreadyAvailable||[]).includes(server));
    const wasAlready=r.mode==='managed'&&ok&&(r.alreadyAvailable||[]).includes(server)&&!(r.installed||[]).includes(server);
    if(installedNow){
      keepDisabled=true;
      btn.textContent='Installed';
      btn.disabled=true;
      btn.classList.add('lsp-run-done');
      btn.title='Already installed and available';
      if(status)status.textContent=(wasAlready?'Already available: ':'Installed: ')+server+' · managed'+(r.durationMs!=null?' · '+r.durationMs+'ms':'');
    }else if(status){
      status.textContent=(ok?'Completed':'Failed')+' · '+server+' · '+(r.mode||'command')+(r.durationMs!=null?' · '+r.durationMs+'ms':'')+(r.error?' · '+r.error:'');
    }
    if(out){
      const parts=[];
      if(r.output)parts.push(r.output);
      if(r.stdout&&r.stdout!==r.output)parts.push(r.stdout);
      if(r.stderr)parts.push('[stderr] '+r.stderr);
      if(r.error&&!r.output&&!r.stderr)parts.push(r.error);
      out.textContent=parts.join(String.fromCharCode(10))||'(no output)';
      out.classList.remove('hidden');
    }
    toast((ok?'Command finished: ':'Command failed: ')+server,ok?'ok':'bad');
    await loadStatus();await loadConfigView();
    if(typeof loadLspPage==='function')await loadLspPage();
  }catch(e){
    if(status)status.textContent='Failed · '+e.message;
    if(out){out.textContent=e.message;out.classList.remove('hidden');}
    toast('Command failed: '+e.message,'bad');
  }finally{if(!keepDisabled){btn.disabled=false;btn.textContent=oldText;}}
}
async function runLspTableManualCommand(btn){
  const server=btn.dataset.lspManualRun;const os=btn.dataset.lspManualOs;const index=Number(btn.dataset.lspManualIndex);
  const msgEl=$('#lspPageMsg')||$('#lspSrvMsg');
  const oldText=btn.textContent;btn.disabled=true;btn.textContent='Running…';
  if(msgEl)msgEl.textContent='Running manual command for '+server+'…';
  try{
    const r=await j('/api/lsp/run-command',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({server:server,os:os,index:index,confirm:true})});
    const ok=r.ok===true;const nl=String.fromCharCode(10);
    const parts=[];
    parts.push((ok?'Completed':'Failed')+' · '+server+' · '+(r.mode||'shell')+(r.durationMs!=null?' · '+r.durationMs+'ms':'')+(r.error?' · '+r.error:''));
    if(r.command)parts.push('$ '+r.command);
    if(r.output)parts.push(r.output);
    if(r.stdout&&r.stdout!==r.output)parts.push(r.stdout);
    if(r.stderr)parts.push('[stderr]'+nl+r.stderr);
    if(r.error&&!r.output&&!r.stderr)parts.push(r.error);
    if(msgEl)msgEl.textContent=(ok?'Completed: ':'Failed: ')+server+' ('+(r.command||'')+')';
    openPreviewModal('Run command: '+server,(ok?'Completed':'Failed')+' · '+server+' · '+(r.durationMs!=null?r.durationMs+'ms':''),parts.join(nl),'Copy output');
    toast((ok?'Command finished: ':'Command failed: ')+server,ok?'ok':'bad');
    await loadStatus();await loadConfigView();
    if(typeof loadLspPage==='function')await loadLspPage();
  }catch(e){
    if(msgEl)msgEl.textContent='Run failed: '+e.message;
    toast('Run failed: '+e.message,'bad');
  }finally{btn.disabled=false;btn.textContent=oldText;}
}
async function openLspInstallGuide(serverId){
  let sv=null;
  for(const st of [LSP_PAGE_STATUS,LSP_CATALOG_STATUS]){
    if(st&&Array.isArray(st.servers)){sv=st.servers.find(function(x){return x.id===serverId;});if(sv)break;}
  }
  if(!sv){try{const d=await j('/api/lsp/status');LSP_PAGE_STATUS=d;sv=(d.servers||[]).find(function(x){return x.id===serverId;});}catch(e){}}
  if(!sv){toast('LSP server not found: '+serverId,'bad');return;}
  let guide=sv.installer&&sv.installer.guide?sv.installer.guide:null;
  let extraInfo=null;let commands=null;let currentOs=null;
  try{
    const gd=await j('/api/lsp/guide?server='+encodeURIComponent(serverId));
    if(gd&&gd.guide)guide=gd.guide;
    if(gd&&gd.server)extraInfo={settings:gd.server.settings,initOptions:gd.server.initOptions,install:gd.server.install};
    if(gd&&gd.commands)commands=gd.commands;
    if(gd&&gd.currentOs)currentOs=gd.currentOs;
  }catch(e){}
  if(!guide)guide={summary:((sv.installer||{}).hint||sv.installHint||'Install this language server manually.')};
  const inst=sv.installer||{};
  const nl=String.fromCharCode(10);
  const ins=extraInfo&&extraInfo.install?extraInfo.install:null;
  let rawText='';
  if(ins){
    const parts=['Installer: '+ins.kind];
    if(ins.version)parts.push('version '+ins.version);
    if(ins.bin)parts.push('binary '+ins.bin);
    const pkgs=[].concat(ins.packages||[],ins.package?[ins.package]:[]);
    if(pkgs.length)parts.push('packages '+pkgs.join(', '));
    if(ins.requires&&ins.requires.length)parts.push('requires '+ins.requires.join(', '));
    if(ins.kind==='manual')parts.push('no automatic installer (manual/system server)');
    rawText+=parts.join(' · ')+nl+nl;
  }
  rawText+=lspManualGuideText(sv, guide);
  if(extraInfo){rawText+=nl+'Default language settings: '+JSON.stringify(extraInfo.settings||{})+nl+'Default initializationOptions: '+JSON.stringify(extraInfo.initOptions||{})+nl;}
  const title=(inst.kind==='manual'?'Install ':'Server info: ')+(sv.name||sv.id)+' ('+sv.id+')';
  const subtitle=inst.kind==='manual'?(inst.hint||sv.installHint||'Manual / system install instructions'):('Managed installer: '+inst.kind+(inst.hint?' · '+inst.hint:''));
  openLspInfoModal(sv, guide, extraInfo, commands, currentOs, rawText, inst, title, subtitle);
}
function openLspServersModal(){
  const html='<div class="muted small" style="margin-bottom:8px">Installed language servers are detected automatically from PATH and the Marina-managed folder <code id="lspSrvRoot">$MARINA_HOME/lsp-servers</code>. Installing downloads packages or official release assets only into that folder (no admin rights, no global npm). Servers start lazily on the first LSP query, preview refactors by default, and only edit files when explicitly asked with apply:true. Every server row has an info icon with setup details, commands, default settings and initializationOptions; nothing downloads until you click Install.</div>'
    +'<div class="row" style="margin-bottom:8px"><button id="lspInstallAll" type="button" class="btn-xs">Install missing (auto)</button><button id="lspSrvRefresh" type="button" class="btn-xs">Refresh</button><span id="lspSrvMsg" class="muted small"></span></div>'
    +'<div style="overflow:auto;max-height:55vh"><table class="table"><thead><tr><th>Server</th><th>Languages</th><th>Status</th><th>Binary / install source</th><th>Action</th></tr></thead><tbody id="lspSrvList"><tr><td colspan="5" class="muted">Loading LSP catalog…</td></tr></tbody></table></div>';
  openModal('LSP Language Servers',html);
  $('#lspSrvRefresh').onclick=function(){refreshLspCatalogModal(true);};
  $('#lspInstallAll').onclick=function(){installLspServers({allMissing:true},this);};
  $('#lspSrvList').addEventListener('click',function(ev){
    const m=ev.target.closest('button[data-lsp-manual-run]');if(m){runLspTableManualCommand(m);return;}
    const g=ev.target.closest('button[data-lsp-guide]');if(g){openLspInstallGuide(g.dataset.lspGuide);return;}
    const b=ev.target.closest('button[data-lsp-install]');if(!b)return;
    installLspServers({servers:[b.dataset.lspInstall], force:b.dataset.lspForce==='1'},b);
  });
  refreshLspCatalogModal();
}
$('#langAdd').onclick=openAddLanguageModal;
$('#langLspServersBtn').onclick=openLspServersModal;
let LSP_PAGE_STATUS=null;
function renderLspPageStatus(msg){
  const st=LSP_PAGE_STATUS||{};
  const servers=st.servers||[];
  const list=$('#lspPageList');if(list)list.innerHTML=lspServerRowsHtml(servers);
  const avail=servers.filter(function(s){return s.available;}).length;
  const total=servers.filter(function(s){return s.enabled;}).length;
  const running=(st.running||[]).map(function(r){return r.id;});
  const osLabel=({windows:'Windows',macos:'macOS',linux:'Linux'})[st.currentOs]||st.currentOs||'';
  const sum=$('#lspPageSummary');if(sum)sum.textContent=(st.ok===false?'adapter disabled · ':'')+avail+'/'+total+' available'+(osLabel?' · OS: '+osLabel:'')+' · '+(running.length?'running: '+running.join(', '):'idle (lazy start)');
  const paths=$('#lspPagePaths');
  if(paths)paths.innerHTML='Managed root: <code>'+esc(st.managedRoot||'')+'</code> · Symbol cache: <code>'+esc(st.cacheDir||'')+'</code> · Watched files: '+esc(st.watchedFiles==null?0:st.watchedFiles);
  const msgEl=$('#lspPageMsg');if(msgEl&&msg)msgEl.textContent=msg;
  const btn=$('#lspPageInstallMissing');if(btn)btn.disabled=!servers.some(function(s){return !s.available&&s.installer&&s.installer.supported;});
}
async function loadLspPage(force){
  try{
    LSP_PAGE_STATUS=await j('/api/lsp/status'+(force?'?refresh=1':''));
    renderLspPageStatus('');
  }catch(e){const m=$('#lspPageMsg');if(m)m.textContent='LSP status failed: '+e.message;}
}
async function installLspPageServers(body,btn){
  const msgEl=$('#lspPageMsg');if(btn)btn.disabled=true;
  if(msgEl)msgEl.textContent='Installing LSP server(s) into Marina-managed folder… (this may take a minute)';
  try{
    const r=await j('/api/lsp/install',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(r.lsp)LSP_PAGE_STATUS=r.lsp;
    const installed=(r.installed||[]).map(function(x){return x.server;});
    const failed=(r.failed||[]).map(function(x){return x.server+': '+(x.error||'failed');});
    const manual=(r.manual||[]).map(function(x){return x.server;});
    let text='';
    if(r.error)text='Install failed: '+r.error;
    else{
      text=(installed.length?'Installed: '+installed.join(', '):'Nothing installed')+(failed.length?' · Failed: '+failed.join(' | '):'')+(manual.length?' · Manual/system: '+manual.join(', '):'');
      toast(installed.length?'Installed LSP: '+installed.join(', '):(failed.length?'LSP install failed':'No LSP changes'),failed.length?'bad':'ok');
    }
    if(text)renderLspPageStatus(text);
    await loadLspPage();if(text&&$('#lspPageMsg'))$('#lspPageMsg').textContent=text;
    await loadStatus();await loadConfigView();
  }catch(e){
    if(msgEl)msgEl.textContent='Install failed: '+e.message;
    toast('LSP install failed: '+e.message,'bad');
    if(btn)btn.disabled=false;
  }
}
async function runLspSmoke(live,btn){
  const msgEl=$('#lspPageMsg'); if(btn)btn.disabled=true;
  if(msgEl)msgEl.textContent=live?'Running live smoke matrix (lazily initializing available LSP servers)…':'Running smoke matrix…';
  try{
    const r=await j('/api/lsp/smoke',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({live:!!live})});
    const rows=r.rows||[];
    const lines=[];
    lines.push('Catalog smoke matrix'+(live?' (live)':'')+': '+(r.mapped||0)+'/'+(r.total||0)+' language mappings ok · '+(r.available||0)+' available');
    lines.push('Installer providers: '+Object.keys(r.installerCounts||{}).map(function(k){return k+': '+r.installerCounts[k];}).join(', '));
    if(r.mappingFailed&&r.mappingFailed.length)lines.push('Mapping failed: '+r.mappingFailed.join(', '));
    if(r.settingsFailed&&r.settingsFailed.length)lines.push('Settings/initOptions missing: '+r.settingsFailed.join(', '));
    if(r.guidesMissing&&r.guidesMissing.length)lines.push('Manual guides missing: '+r.guidesMissing.join(', '));
    if(live)lines.push('Live initialize: '+(r.livePassed||0)+' passed / '+(r.liveFailed||0)+' failed ('+(r.liveRan||0)+' attempted)');
    lines.push('');
    for(const row of rows){
      const liveTxt=row.live?(row.live.ok?'live ok '+(row.live.ms||0)+'ms':'live FAILED: '+row.live.error):(live&&(row.available?'not run':'skipped'));
      lines.push((row.id+'                ').slice(0,16)+' '+String(row.installer||'').padEnd(9)+' '+String(row.mapped?'map-ok':'MAP-FAIL').padEnd(8)+' '+String(row.available?'available':'missing').padEnd(9)+' '+(row.hasSettings&&row.hasInitOptions?'cfg':'CFG-MISSING')+' '+(row.hasGuide?'guide':'NO-GUIDE')+(liveTxt?' · '+liveTxt:''));
    }
    const title='LSP smoke matrix'+(live?' (live)':'');
    openPreviewModal(title,(r.ok?'OK':'issues found')+' · '+(r.mapped||0)+'/'+(r.total||0)+' mapped · '+(r.available||0)+' available'+(live?' · live '+(r.livePassed||0)+'/'+(r.liveRan||0)+' passed':''),lines.join(String.fromCharCode(10)),'Copy matrix');
    if(msgEl)msgEl.textContent=(r.ok?'Smoke OK':'Smoke issues')+' · '+r.mapped+'/'+r.total+' mapped · '+r.available+' available'+(live?' · live '+(r.livePassed||0)+'/'+(r.liveRan||0):'');
    toast(title+': '+(r.ok?'all checks ok':'see report'),r.ok?'ok':'warn');
    await loadLspPage();
  }catch(e){if(msgEl)msgEl.textContent='Smoke matrix failed: '+e.message;toast('Smoke matrix failed: '+e.message,'bad');}
  finally{if(btn)btn.disabled=false;}
}
if($('#lspPageSmoke'))$('#lspPageSmoke').onclick=function(){runLspSmoke(false,this);};
if($('#lspPageSmokeLive'))$('#lspPageSmokeLive').onclick=function(){runLspSmoke(true,this);};
if($('#lspPageRefresh'))$('#lspPageRefresh').onclick=function(){loadLspPage(true);loadStatus();loadConfigView();};
if($('#lspPageInstallMissing'))$('#lspPageInstallMissing').onclick=function(){installLspPageServers({allMissing:true},this);};
if($('#lspPageSync'))$('#lspPageSync').onclick=async function(){
  const msgEl=$('#lspPageMsg');if(msgEl)msgEl.textContent='Auto-syncing project languages + LSP servers…';
  try{
    const r=await j('/api/lsp/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});
    const added=r.added||[];const matched=(r.lsp&&r.lsp.matched)||[];const avail=matched.filter(function(m){return m.available;});const missing=matched.filter(function(m){return !m.available;});
    if(r.lsp)LSP_PAGE_STATUS=r.lsp;
    const msg='Auto-synced '+(added.length?('+'+added.length+' language'+(added.length===1?'':'s')):'languages')+' ('+(r.languageServers||[]).length+' total) · LSP '+avail.length+' available'+(avail.length?': '+avail.map(function(m){return m.server;}).join(', '):'')+(missing.length?' · missing: '+missing.map(function(m){return m.server;}).join(', '):'');
    await loadLspPage();if($('#lspPageMsg'))$('#lspPageMsg').textContent=msg;$('#cfgMsg').textContent=msg;toast('Auto-sync (LSP): '+avail.length+' available'+(missing.length?' / '+missing.length+' missing':''),'ok');
    await loadStatus();await loadConfigView();
  }catch(e){if(msgEl)msgEl.textContent='Auto-sync failed: '+e.message;toast('Auto-sync failed: '+e.message,'bad');}
};
if($('#lspPageList'))$('#lspPageList').addEventListener('click',function(ev){
  const m=ev.target.closest('button[data-lsp-manual-run]');if(m){runLspTableManualCommand(m);return;}
  const g=ev.target.closest('button[data-lsp-guide]');if(g){openLspInstallGuide(g.dataset.lspGuide);return;}
  const b=ev.target.closest('button[data-lsp-install]');if(!b)return;
  installLspPageServers({servers:[b.dataset.lspInstall], force:b.dataset.lspForce==='1'},b);
});
if($('#lspPageGuide'))$('#lspPageGuide').onclick=async function(){
  try{
    const d=await j('/api/resource/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({uri:'marina://lsp/'+encodeURIComponent('lsp://guide')})});
    const txt=((d.result&&d.result.contents)||[]).map(function(c){return c.text||'';}).join(String.fromCharCode(10));
    openPreviewModal('LSP guide','lsp://guide',txt||JSON.stringify(d,null,2),'Copy guide');
  }catch(e){const m=$('#lspPageMsg');if(m)m.textContent='Guide failed: '+e.message;}
};
$('#langSync').onclick=async function(){try{let r;try{r=await j('/api/lsp/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});}catch(_e){r=await j('/api/language/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({force:true})});}const added=r.added||[];const total=(r.languageServers||[]).length;const list=added.length<=6?added.join(', '):(added.slice(0,6).join(', ')+'…');const matched=(r.lsp&&r.lsp.matched)||[];const avail=matched.filter(function(m){return m.available;});const missing=matched.filter(function(m){return !m.available;});const lspPart=r.lsp?(' · LSP '+avail.length+' available'+(avail.length?': '+avail.map(function(m){return m.server;}).join(', '):'')+(missing.length?' · missing '+missing.length:'')):'';const msg=(added.length?('Synced detected languages: +'+added.length+' ('+total+' total): '+list):('Languages already in sync ('+total+' references)'))+lspPart;$('#cfgMsg').textContent=msg;toast(added.length?('Added '+added.length+' detected language'+(added.length===1?'':'s')+' ('+total+' total)'):('Languages/LSP auto-synced ('+(avail.length||0)+' LSP available)'),'ok');await loadStatus();await loadConfigView();}catch(e){$('#cfgMsg').textContent='Language sync failed: '+e.message;}};
$('#langAuto').onchange=async function(){const enabled=this.checked;try{const r=await j('/api/language/auto',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enabled})});let lspNote='';if(enabled){try{const s=await j('/api/lsp/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});const av=((s.lsp&&s.lsp.matched)||[]).filter(function(m){return m.available;}).length;lspNote=' · LSP '+av+' available';}catch(_e){}}toast('Language auto-sync '+(enabled?'enabled':'disabled')+lspNote,'ok');$('#cfgMsg').textContent='Language auto-sync '+(enabled?'enabled':'disabled')+(r.added&&r.added.length?' · added '+r.added.join(', '):'')+lspNote;loadStatus();loadConfigView();loadAppSettings();}catch(e){toast('Language auto toggle failed: '+e.message,'bad');this.checked=!enabled;}};
$('#cfgLangs').addEventListener('click',async function(ev){
  const more=ev.target.closest('button[data-lang-more]');
  if(more){LANG_SHOW_ALL=more.getAttribute('data-lang-more')==='1';renderLanguageChips(LAST_LANGUAGE_SERVERS);return;}
  const b=ev.target.closest('button[data-act="lang-remove"]');if(!b)return;
  try{await j('/api/language/remove',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:b.dataset.lang})});loadStatus();loadConfigView();$('#cfgMsg').textContent='Removed '+b.dataset.lang;toast('Removed language server: '+b.dataset.lang,'ok');}
  catch(e){$('#cfgMsg').textContent='Remove failed: '+e.message;}
});
$('#cfgExternal').addEventListener('click',async function(ev){
  const b=ev.target.closest('button[data-act="ext-toggle"]');if(!b)return;
  b.disabled=true;
  try{await j('/api/adapters/'+encodeURIComponent(b.dataset.id),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:b.dataset.enable==='1'})});$('#cfgMsg').textContent='External MCP '+b.dataset.id+' '+(b.dataset.enable==='1'?'enabled':'disabled');toast('External MCP '+b.dataset.id+' '+(b.dataset.enable==='1'?'enabled':'disabled'),'ok');await loadStatus();await loadToolToggles();await loadTools();await loadResourcesPrompts();await loadConfigView();}
  catch(e){$('#cfgMsg').textContent='External toggle failed: '+e.message;toast('External toggle failed','bad');}
  b.disabled=false;
});
let memEditId='';
$('#addMemBtn').onclick=function(){memEditId='';$('#memSaveBtn').textContent='Save memory';$('#memTitle').value='';$('#memContent').value='';$('#memTags').value='';$('#memProject').value='';$('#memForm').classList.remove('hidden');$('#memTitle').focus();};
$('#memCancelBtn').onclick=function(){memEditId='';$('#memSaveBtn').textContent='Save memory';$('#memForm').classList.add('hidden');};
$('#memEditBtn').onclick=async function(){
  const id=$('#memSel').value;if(!id){$('#memMsg').textContent='Select a memory first, then click Edit';return;}
  try{const d=await j('/api/memory/get?id='+encodeURIComponent(id));const n=d.note||{};
    $('#memTitle').value=n.title||'';$('#memTags').value=(n.tags||[]).join(', ');$('#memProject').value=n.project||'';$('#memContent').value=n.content||'';
    memEditId=id;$('#memSaveBtn').textContent='Save changes';$('#memForm').classList.remove('hidden');
    $('#memMsg').textContent='Editing: '+(n.title||id);$('#memContent').focus();
  }catch(e){$('#memMsg').textContent='Edit load failed: '+e.message;}
};
$('#memSaveBtn').onclick=async function(){
  const content=$('#memContent').value;if(!content.trim()){$('#memMsg').textContent='Content is required';return;}
  const tags=$('#memTags').value.split(',').map(function(s){return s.trim();}).filter(Boolean);
  const wasEdit=!!memEditId;
  try{await j('/api/memory/add',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:memEditId||undefined,title:$('#memTitle').value.trim(),content:content,tags:tags,project:$('#memProject').value.trim()||undefined})});
    memEditId='';$('#memSaveBtn').textContent='Save memory';
    $('#memForm').classList.add('hidden');$('#memTitle').value='';$('#memContent').value='';$('#memTags').value='';$('#memProject').value='';$('#memMsg').textContent=wasEdit?'Memory updated':'Memory saved';toast(wasEdit?'Memory updated':'Memory saved','ok');loadMemory();loadStatus();loadResourcesPrompts();
  }catch(e){$('#memMsg').textContent='Save failed: '+e.message;}
};
$('#delMemBtn').onclick=async function(){
  const id=$('#memSel').value;if(!id)return;if(!await uiConfirm('Delete this memory note?'))return;
  try{await j('/api/memory/delete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:id})});$('#memMsg').textContent='Memory deleted';toast('Memory deleted','ok');loadMemory();loadStatus();loadResourcesPrompts();}
  catch(e){$('#memMsg').textContent='Delete failed: '+e.message;}
};
$('#memTable').addEventListener('click',async function(ev){const tr=ev.target.closest('tr[data-mem-row]');if(!tr)return;const id=tr.dataset.memRow;const sel=$('#memSel');if(sel)sel.value=id;try{const d=await j('/api/memory/get?id='+encodeURIComponent(id));const n=d.note||{};openPreviewModal('Memory note',(n.title||id)+' · '+(n.project?('project: '+n.project):'all projects')+' · tags: '+((n.tags||[]).join(', ')||'—'),n.content||'','Copy memory');}catch(e){$('#memMsg').textContent='Read failed: '+e.message;}});
$('#pmAddBtn').onclick=function(){$('#pmName').readOnly=false;$('#pmSaveBtn').textContent='Save project memory';$('#pmForm').classList.remove('hidden');$('#pmName').focus();};
$('#pmCancelBtn').onclick=function(){$('#pmForm').classList.add('hidden');$('#pmName').readOnly=false;$('#pmSaveBtn').textContent='Save project memory';};
$('#pmEditBtn').onclick=async function(){
  const name=$('#pmSel').value;if(!name){$('#pmMsg').textContent='Select a project memory first, then click Edit';return;}
  try{const d=await j('/api/project-memory/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name})});
    $('#pmName').value=d.name||name;$('#pmName').readOnly=true;$('#pmContent').value=d.content||'';
    $('#pmSaveBtn').textContent='Save changes';$('#pmForm').classList.remove('hidden');
    $('#pmMsg').textContent='Editing: '+(d.name||name);$('#pmContent').focus();
  }catch(e){$('#pmMsg').textContent='Edit load failed: '+e.message;}
};
$('#pmSaveBtn').onclick=async function(){
  const name=$('#pmName').value.trim();const content=$('#pmContent').value;
  if(!name){$('#pmMsg').textContent='Type a name first. Example: how-to-run-tests';$('#pmName').focus();return;}
  if(!content.trim()){$('#pmMsg').textContent='Write the memory text first.';return;}
  try{await j('/api/project-memory/write',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name,content:content})});
    $('#pmForm').classList.add('hidden');$('#pmName').value='';$('#pmName').readOnly=false;$('#pmSaveBtn').textContent='Save project memory';$('#pmContent').value='';$('#pmMsg').textContent='Project memory saved: '+name;toast('Project memory saved','ok');loadProjectMemories();loadResourcesPrompts();}
  catch(e){$('#pmMsg').textContent='Save failed: '+e.message;}
};
$('#pmReadBtn').onclick=async function(){
  const name=$('#pmSel').value;if(!name)return;
  try{const d=await j('/api/project-memory/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name})});openPreviewModal('Project memory', '.marina/memory/' + d.path, d.content, 'Copy memory');}
  catch(e){$('#pmMsg').textContent='Read failed: '+e.message;}
};
$('#pmDelBtn').onclick=async function(){
  const name=$('#pmSel').value;if(!name)return;if(!await uiConfirm('Delete this project memory?'))return;
  try{await j('/api/project-memory/delete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name})});$('#pmMsg').textContent='Project memory deleted';toast('Project memory deleted','ok');loadProjectMemories();loadResourcesPrompts();}
  catch(e){$('#pmMsg').textContent='Delete failed: '+e.message;}
};
$('#pmTable').addEventListener('click',function(ev){const tr=ev.target.closest('tr[data-pm-row]');if(!tr)return;const sel=$('#pmSel');if(sel)sel.value=tr.dataset.pmRow;const rb=$('#pmReadBtn');if(rb)rb.click();});
async function loadToolUsage(){
  try{const d=await j('/api/tool-usage');const tools=d.tools||[];
    const total=Number(d.total)||0;
    const errors=tools.reduce(function(n,t){return n+(Number(t.errors)||0);},0);
    LAST_USAGE={total:total,errors:errors,source:d.source||'audit'};
    updateUsageKpis();
    const el=$('#toolUsage'); if(!el) return;
    if(!tools.length){el.innerHTML='<span class="muted">No tool calls yet.</span>';return;}
    const max=Math.max.apply(null,tools.map(function(t){return Number(t.count)||0;}).concat([1]));
    el.innerHTML='<div class="usage-head"><span>'+esc(total)+' total call'+(total===1?'':'s')+'</span><span class="badge">'+esc(d.source||'audit')+'</span></div><div class="table-wrap"><table><thead><tr><th>Tool</th><th>Count</th><th>Usage</th><th>Errors</th></tr></thead><tbody>'+tools.map(function(t){const pct=Math.round(((Number(t.count)||0)/max)*100);return '<tr><td class="mono">'+esc(t.tool)+'</td><td>'+esc(t.count)+'</td><td><div class="bar" title="'+pct+'%"><div class="bar-fill" style="width:'+pct+'%"></div></div></td><td>'+(Number(t.errors)?'<span class="badge bad" title="'+esc(t.lastError?('Last error: '+String(t.lastError).replace(/"/g,'')+(t.lastErrorAt?' ('+t.lastErrorAt+')':'')):'Failures recorded before error details were stored')+'">'+esc(t.errors)+'</span>':esc(t.errors||0))+'</td></tr>';}).join('')+'</tbody></table></div>';
  }catch(e){const el=$('#toolUsage'); if(el) el.innerHTML='<span class="muted">Tool usage load failed: '+esc(e.message)+'</span>';}
}
async function refreshUsage(){
  if(SERVER_STOPPED||document.hidden)return;
  if(typeof refreshUsage.busy!=='undefined'&&refreshUsage.busy)return;
  refreshUsage.busy=true;
  try{await Promise.allSettled([loadToolUsage(),loadExecutions()]);}catch(_){/* ignore */}
  refreshUsage.busy=false;
}
function execStatusBadge(st){
  if(st==='succeeded')return '<span class="badge ok">Succeeded</span>';
  if(st==='failed')return '<span class="badge bad">Failed</span>';
  if(st==='running')return '<span class="badge warn">Running</span>';
  if(st==='confirmation_required')return '<span class="badge warn">Needs confirmation</span>';
  if(st==='denied_by_policy')return '<span class="badge bad">Denied by policy</span>';
  if(st==='disabled_by_mode'||st==='disabled_by_config')return '<span class="badge">'+esc(String(st).replace(/_/g,' '))+'</span>';
  return '<span class="badge warn">'+esc(st||'unknown')+'</span>';
}
async function loadExecutions(){
  try{const d=await j('/api/executions');const active=(d.queue||[]).concat(d.running||[]);
    const recent=(d.recent||[]).slice(0,10);
    const queueEl=$('#execQueue'); const lastEl=$('#lastExec');
    if(queueEl){ if(active.length){
      queueEl.innerHTML='<div class="table-wrap"><table><thead><tr><th>Task</th><th>Tool</th><th>Status</th></tr></thead><tbody>'+active.map(function(e){return '<tr><td>'+esc(e.taskLabel||'')+'</td><td class="mono">'+esc(e.tool||'')+'</td><td>'+execStatusBadge(String(e.status||'queued'))+'</td></tr>';}).join('')+'</tbody></table></div>';
    } else if(recent.length){
      queueEl.innerHTML='<div class="usage-head"><span>Queue idle &middot; showing recent executions</span><span class="badge">'+recent.length+' recent</span></div><div class="table-wrap"><table><thead><tr><th>Task</th><th>Tool</th><th>Status</th><th>ms</th></tr></thead><tbody>'+recent.map(function(e){return '<tr><td>'+esc(e.taskLabel||'')+'</td><td class="mono">'+esc(e.tool||'')+'</td><td>'+execStatusBadge(String(e.status||'unknown'))+'</td><td>'+esc(e.durationMs==null?'':e.durationMs)+'</td></tr>';}).join('')+'</tbody></table></div>';
    } else {
      queueEl.innerHTML='<span class="muted">No executions queued.</span>';
    } }
    const last=d.last;
    if(!lastEl) return;
    if(!last){lastEl.innerHTML='<span class="muted">No executions yet.</span>';return;}
    const st=String(last.status||'');
    const badge=execStatusBadge(st);
    const label=last.taskLabel||((last.task!=null?'Task-'+last.task+': ':'')+(last.tool||''));
    const meta=[last.id||'',last.durationMs!=null?last.durationMs+' ms':'',last.adapter||''].filter(Boolean);
    lastEl.innerHTML='<div class="row">'+badge+' <b>'+esc(label)+'</b></div><div class="muted" style="margin-top:6px;font-size:12px">'+esc(meta.join(' · '))+'</div>'+(last.error?'<pre style="margin-top:8px">'+esc(last.error)+'</pre>':'');
  }catch(e){const queueEl=$('#execQueue'); if(queueEl) queueEl.innerHTML='<span class="muted">Executions load failed: '+esc(e.message)+'</span>';}
}
/* ---------- Ecosystem & packs ---------- */
let ECO_STATE={ecosystem:null,catalog:[],packs:[],keys:[],outdated:null,packsOutdated:null,remoteCatalog:null,packsRemote:null};
function ecoSigBadge(status){
  const s=String(status||'unsigned');
  const cls=s==='trusted'?'ok':(s==='invalid'?'bad':(s==='untrusted'?'warn':''));
  return '<span class="badge '+cls+'">'+esc(s)+'</span>';
}
function ecoFormatTime(value){
  if(!value)return '-';
  const d=new Date(value);
  if(isNaN(d.getTime()))return String(value);
  return d.toLocaleString();
}
function renderEcoCatalog(){
  const q=String(($('#ecoCatalogSearch')&&$('#ecoCatalogSearch').value)||'').toLowerCase();
  const sig=($('#ecoSigFilter')&&$('#ecoSigFilter').value)||'';
  const tier=($('#ecoTierFilter')&&$('#ecoTierFilter').value)||'';
  const all=ECO_STATE.catalog||[];
  const list=all.filter(function(e){
    if(sig&&String(e.signatureStatus||'unsigned')!==sig)return false;
    if(tier&&String(e.tier||'')!==tier)return false;
    if(!q)return true;
    const hay=[e.id,e.name,e.type,e.tier,e.license,e.risk,(e.tags||[]).join(' '),e.pkg||''].join(' ').toLowerCase();
    return hay.indexOf(q)>=0;
  });
  if($('#ecoCatalogCount'))$('#ecoCatalogCount').textContent=list.length+' of '+all.length+' manifests';
  const tb=$('#ecoCatalogTable');
  if(!tb)return;
  const upMap={};
  if(ECO_STATE.outdated&&ECO_STATE.outdated.ok){
    (ECO_STATE.outdated.manifests||[]).forEach(function(m){if(m&&m.updateAvailable)upMap[m.id]=m;});
  }
  const rowsHtml=list.map(function(e){
    const upd=upMap[e.id];
    const ownBuiltIn=String(e.tier||'')==='own'&&String(e.signatureStatus||'unsigned')==='trusted';
    const ownUnsigned=String(e.tier||'')==='own'&&String(e.signatureStatus||'unsigned')==='unsigned';
    const sigCell=ownBuiltIn
      ? '<span class="badge ok" title="Built-in Marina own adapter signed with the Marina Team release key (built-in trusted anchor).">trusted (own)</span>'
      : (ownUnsigned
        ? '<span class="badge" title="Built-in Marina own adapter without a release signature.">unsigned (own)</span>'
        : ecoSigBadge(e.signatureStatus));
    const state=(e.valid?'<span class="badge ok">valid</span>':'<span class="badge bad">invalid</span>')+(upd?' <span class="badge warn" title="Remote version '+(upd.latest?esc(upd.latest):'updated')+'">update'+(upd.latest?' '+esc(upd.latest):'')+'</span>':'');
    const actions='<button class="btn-xs" type="button" data-act="eco-catalog-detail" data-id="'+esc(e.id)+'">Details</button>'
      +(upd?' <button class="btn-xs" type="button" data-act="eco-catalog-upgrade" data-id="'+esc(e.id)+'" title="Upgrade local manifest to the remote version">Upgrade</button>':'')
      +(e.local?' <button class="btn-xs danger" type="button" data-act="eco-catalog-remove" data-id="'+esc(e.id)+'" title="Remove this local manifest from the catalog">Remove</button>':'');
    return '<tr><td><b>'+esc(e.id)+'</b>'+(e.local?' <span class="tag">local</span>':'')+'</td>'
      +'<td>'+esc(String(e.name||'').slice(0,90))+'</td>'
      +'<td class="muted">'+esc(e.type||'')+'</td>'
      +'<td><span class="badge">'+esc(e.tier||'')+'</span></td>'
      +'<td class="muted">'+esc(e.risk||'')+'</td>'
      +'<td>'+sigCell+'</td>'
      +'<td>'+state+'</td>'
      +'<td><span class="row-actions nowrap">'+actions+'</span></td></tr>';
  }).join('');
  const localIds={};
  all.forEach(function(e){localIds[e.id]=true;});
  let remoteRows='';
  if(ECO_STATE.remoteCatalog&&ECO_STATE.remoteCatalog.ok){
    const remoteList=(ECO_STATE.remoteCatalog.entries||[]).filter(function(e){
      if(!e||!e.id||localIds[e.id]||e.valid!==true||e.accepted!==true)return false;
      if(sig&&String(e.signatureStatus||'unsigned')!==sig)return false;
      if(tier&&String(e.tier||'')!==tier)return false;
      if(q){
        const hay=[e.id,e.name,e.type,e.tier,e.license,e.risk,e.pkg||''].join(' ').toLowerCase();
        if(hay.indexOf(q)<0)return false;
      }
      return true;
    });
    remoteRows=remoteList.map(function(e){
      return '<tr><td><b>'+esc(e.id)+'</b> <span class="tag">remote</span></td>'
        +'<td>'+esc(String(e.name||'').slice(0,90))+(e.version?' <span class="muted small">v'+esc(String(e.version))+'</span>':'')+'</td>'
        +'<td class="muted">'+esc(e.type||'')+'</td>'
        +'<td><span class="badge">'+esc(e.tier||'remote')+'</span></td>'
        +'<td class="muted">'+esc(e.risk||'')+'</td>'
        +'<td>'+ecoSigBadge(e.signatureStatus)+'</td>'
        +'<td><span class="badge ok">valid</span></td>'
        +'<td><span class="row-actions nowrap"><button class="btn-xs" type="button" data-act="eco-catalog-install" data-id="'+esc(e.id)+'" title="Install this remote manifest into the local catalog">Install</button></span></td></tr>';
    }).join('');
  }
  tb.innerHTML=(rowsHtml||remoteRows)?(rowsHtml+remoteRows):'<tr><td colspan="8" class="muted">No catalog manifests match this filter.</td></tr>';
}
function renderEcoPacks(){
  const tb=$('#ecoPacksTable');
  if(!tb)return;
  const list=ECO_STATE.packs||[];
  if($('#ecoPacksBadge'))$('#ecoPacksBadge').textContent=list.length+' installed';
  const updatesList=(ECO_STATE.packsOutdated&&ECO_STATE.packsOutdated.ok&&ECO_STATE.packsOutdated.outdated)||[];
  const pub=$('#ecoPacksOutdatedBadge');
  if(pub){
    if(ECO_STATE.packsOutdated&&ECO_STATE.packsOutdated.ok&&updatesList.length){
      pub.classList.remove('hidden');
      pub.className='badge warn';
      pub.textContent=updatesList.length+' update'+(updatesList.length===1?'':'s')+' available';
    }else{
      pub.classList.add('hidden');
    }
  }
  if(!list.length){
    tb.innerHTML='<tr><td colspan="6" class="muted">No packs installed. Install one with <code>marina pack install &lt;pack.json&gt;</code>.</td></tr>';
    return;
  }
  const upMap={};
  if(ECO_STATE.packsOutdated&&ECO_STATE.packsOutdated.ok){
    (ECO_STATE.packsOutdated.packs||[]).forEach(function(m){if(m&&m.updateAvailable)upMap[m.id]=m;});
  }
  tb.innerHTML=list.map(function(p){
    const items=p.items||{};
    const sk=(items.skills||[]).length;
    const pr=(items.prompts||[]).length;
    const upd=upMap[p.id];
    const versionCell=esc(p.version||'-')+(upd?' <span class="badge warn" title="Remote version '+(upd.latest?esc(upd.latest):'updated')+'">update'+(upd.latest?' '+esc(upd.latest):'')+'</span>':'');
    const actions=(upd?'<button class="btn-xs" type="button" data-act="eco-pack-upgrade" data-id="'+esc(p.id)+'" title="Upgrade pack to the remote version">Upgrade</button>':'')
      +'<button class="btn-xs" type="button" data-act="eco-pack-verify" data-id="'+esc(p.id)+'">Verify</button>'
      +'<button class="btn-xs danger" type="button" data-act="eco-pack-remove" data-id="'+esc(p.id)+'">Remove</button>';
    return '<tr><td><b>'+esc(p.id)+'</b><div class="muted small">'+esc(String(p.description||'').slice(0,90))+'</div></td>'
      +'<td>'+versionCell+'</td>'
      +'<td>'+ecoSigBadge(p.signatureStatus)+'</td>'
      +'<td class="muted">'+sk+' skills &middot; '+pr+' prompts</td>'
      +'<td class="muted small">'+esc(ecoFormatTime(p.installedAt))+'</td>'
      +'<td><span class="row-actions nowrap">'+actions+'</span></td></tr>';
  }).join('');
}
function renderEcoRemotePacks(){
  const tb=$('#ecoRemotePacksTable');
  if(!tb)return;
  const remote=ECO_STATE.packsRemote;
  const installedIds={};
  (ECO_STATE.packs||[]).forEach(function(p){installedIds[p.id]=true;});
  if(!remote||!remote.ok){
    const note=remote&&remote.error?String(remote.error):'Remote pack catalog is not available in the cache.';
    tb.innerHTML='<tr><td colspan="4" class="muted">'+esc(note)+'</td></tr>';
    return;
  }
  const list=(remote.entries||[]).filter(function(e){return e&&e.id&&e.valid===true;});
  if(!list.length){
    tb.innerHTML='<tr><td colspan="4" class="muted">No remote packs in the cached index.</td></tr>';
    return;
  }
  tb.innerHTML=list.map(function(e){
    const action=installedIds[e.id]
      ? '<span class="badge ok">installed</span>'
      : (e.accepted===true?'<button class="btn-xs" type="button" data-act="eco-remote-pack-install" data-id="'+esc(e.id)+'" title="Fetch, validate and install this remote pack">Install</button>':'<span class="badge bad">rejected</span>');
    return '<tr><td><b>'+esc(e.id)+'</b><div class="muted small">'+esc(String(e.name||'').slice(0,90))+'</div></td>'
      +'<td>'+esc(e.version||'-')+'</td>'
      +'<td class="muted">'+esc(e.author||'-')+'</td>'
      +'<td>'+action+'</td></tr>';
  }).join('');
}
function renderEcoKeys(){
  const tb=$('#ecoKeysTable');
  if(!tb)return;
  const list=ECO_STATE.keys||[];
  if($('#ecoKeysBadge'))$('#ecoKeysBadge').textContent=list.length+' trusted';
  if(!list.length){
    tb.innerHTML='<tr><td colspan="4" class="muted">No trusted keys yet. Paste a publisher public key below, or use <code>marina ecosystem trust &lt;public-key.pem&gt;</code>.</td></tr>';
    return;
  }
  tb.innerHTML=list.map(function(k){
    const nameCell=esc(k.name||'-')+(k.builtin?' <span class="tag" title="Built-in Marina Team release anchor; protected from removal.">built-in</span>':'')+(k.publisher&&k.publisher!==k.name?'<div class="muted small">'+esc(k.publisher)+'</div>':'');
    const actionCell=k.builtin?'<span class="muted small">protected</span>':'<button class="btn-xs danger" type="button" data-act="eco-key-remove" data-id="'+esc(k.keyId)+'">Remove</button>';
    return '<tr><td><code>'+esc(k.keyId)+'</code></td>'
      +'<td>'+nameCell+'</td>'
      +'<td class="muted small">'+esc(k.addedAt?ecoFormatTime(k.addedAt):'built-in')+'</td>'
      +'<td>'+actionCell+'</td></tr>';
  }).join('');
}
function renderEcosystem(){
  const eco=ECO_STATE.ecosystem||{};
  const counts=eco.counts||{};
  const cat=eco.catalog||{};
  const totalManifests=cat.total!=null?Number(cat.total):(ECO_STATE.catalog||[]).length;
  if($('#ecoSummaryBadge'))$('#ecoSummaryBadge').textContent=totalManifests+' manifests · '+(counts.packs||0)+' packs · '+(ECO_STATE.keys||[]).length+' trusted keys';
  if($('#ecoKpiCatalog'))$('#ecoKpiCatalog').textContent=totalManifests;
  if($('#ecoKpiCatalogSub'))$('#ecoKpiCatalogSub').textContent=(cat.valid!=null?cat.valid:0)+' valid · '+(cat.invalid||0)+' invalid · own '+((cat.byTier&&cat.byTier.own)||0);
  if($('#ecoKpiSigned'))$('#ecoKpiSigned').textContent=(cat.signed||0)+' / '+(cat.trusted||0);
  if($('#ecoKpiPacks'))$('#ecoKpiPacks').textContent=counts.packs!=null?counts.packs:(ECO_STATE.packs||[]).length;
  if($('#ecoKpiPacksSub'))$('#ecoKpiPacksSub').textContent=(counts.tools||0)+' tools · '+(counts.resources||0)+' resources · '+(counts.prompts||0)+' prompts';
  if($('#ecoKpiKeys'))$('#ecoKpiKeys').textContent=(ECO_STATE.keys||[]).length;
  if($('#ecoCatalogBadge')){
    const bad=Number(cat.invalid||0);
    $('#ecoCatalogBadge').className='badge '+(cat.ok&&bad===0?'ok':'bad');
    $('#ecoCatalogBadge').textContent=cat.ok&&bad===0?'all valid':(bad+' invalid');
  }
  renderEcoCatalog();
  renderEcoPacks();
  renderEcoRemotePacks();
  renderEcoKeys();
  const rem=eco.remote||{};
  const catOn=!!(rem.catalog&&rem.catalog.configured&&rem.catalog.allowed);
  const pkOn=!!(rem.packs&&rem.packs.configured&&rem.packs.allowed);
  const anyOn=catOn||pkOn;
  const syncBtn=$('#ecoRemoteSyncBtn');
  if(syncBtn){
    syncBtn.disabled=!anyOn;
    syncBtn.title=anyOn
      ? ('Fetch the configured remote '+(catOn&&pkOn?'adapter and pack':(catOn?'adapter':'pack'))+' catalog now')
      : 'Remote catalogs are disabled or not configured. Set catalog.allowRemote=true and catalog.remoteUrl / catalog.packRemoteUrl (or MARINA_ALLOW_REMOTE_CATALOG=1 / MARINA_ALLOW_REMOTE_PACKS=1) in your config, then refresh.';
  }
  const hint=$('#ecoRemoteHint');
  if(hint){
    hint.textContent=anyOn?('remote: '+[catOn?'catalog':'',pkOn?'packs':''].filter(Boolean).join(' + ')+' enabled'):'remote disabled (opt-in)';
    hint.title=anyOn?'Remote sync refreshes the configured catalog cache; nothing is installed automatically.':'Set catalog.allowRemote=true and catalog.remoteUrl / catalog.packRemoteUrl to enable remote browsing and sync.';
  }
  const upAllBtn=$('#ecoUpgradeAllBtn');
  if(upAllBtn){
    const catUpdates=(ECO_STATE.outdated&&ECO_STATE.outdated.ok&&(ECO_STATE.outdated.outdated||[]))||[];
    const packUpdates=(ECO_STATE.packsOutdated&&ECO_STATE.packsOutdated.ok&&(ECO_STATE.packsOutdated.outdated||[]))||[];
    const totalUpdates=catUpdates.length+packUpdates.length;
    upAllBtn.disabled=totalUpdates===0;
    upAllBtn.textContent=totalUpdates?('Upgrade all ('+totalUpdates+')'):'Upgrade all';
    upAllBtn.title=totalUpdates
      ? ('Upgrade '+catUpdates.map(function(m){return m.id;}).concat(packUpdates.map(function(m){return m.id;})) .join(', '))
      : 'No remote updates available';
  }
  const ob=$('#ecoOutdatedBadge');
  if(ob){
    const outList=(ECO_STATE.outdated&&ECO_STATE.outdated.manifests)||[];
    const updates=(ECO_STATE.outdated&&ECO_STATE.outdated.outdated)||[];
    if(ECO_STATE.outdated&&ECO_STATE.outdated.ok){
      ob.classList.remove('hidden');
      ob.className='badge '+(updates.length?'warn':'ok');
      ob.textContent=updates.length?updates.length+' update'+(updates.length===1?'':'s')+' available':'catalog up to date';
      ob.title=outList.map(function(m){return m.id+': '+m.status;}).join(' · ');
    }else{
      ob.classList.add('hidden');
    }
  }
}
async function loadEcosystem(){
  try{
    const results=await Promise.allSettled([j('/api/ecosystem'),j('/api/catalog'),j('/api/packs'),j('/api/ecosystem/trusted-keys'),j('/api/catalog/outdated'),j('/api/packs/outdated'),j('/api/catalog/remote'),j('/api/packs/remote')]);
    const eco=results[0].status==='fulfilled'?results[0].value:{};
    const cat=results[1].status==='fulfilled'?results[1].value:{};
    const pk=results[2].status==='fulfilled'?results[2].value:{};
    const keys=results[3].status==='fulfilled'?results[3].value:{};
    ECO_STATE.ecosystem=eco;
    ECO_STATE.catalog=cat.entries||[];
    ECO_STATE.packs=pk.packs||[];
    ECO_STATE.keys=keys.keys||[];
    ECO_STATE.outdated=results[4].status==='fulfilled'?results[4].value:null;
    ECO_STATE.packsOutdated=results[5].status==='fulfilled'?results[5].value:null;
    ECO_STATE.remoteCatalog=results[6].status==='fulfilled'?results[6].value:null;
    ECO_STATE.packsRemote=results[7].status==='fulfilled'?results[7].value:null;
    if(results[0].status!=='fulfilled'&&results[1].status!=='fulfilled')throw results[0].reason||results[1].reason||new Error('ecosystem unavailable');
    renderEcosystem();
  }catch(e){
    const msg='Ecosystem load failed: '+e.message;
    if($('#ecoSummaryBadge'))$('#ecoSummaryBadge').textContent='unavailable';
    if($('#ecoCatalogTable'))$('#ecoCatalogTable').innerHTML='<tr><td colspan="8" class="muted">'+esc(msg)+'</td></tr>';
    if($('#ecoPacksTable'))$('#ecoPacksTable').innerHTML='<tr><td colspan="6" class="muted">'+esc(msg)+'</td></tr>';
    if($('#ecoRemotePacksTable'))$('#ecoRemotePacksTable').innerHTML='<tr><td colspan="4" class="muted">'+esc(msg)+'</td></tr>';
    if($('#ecoKeysTable'))$('#ecoKeysTable').innerHTML='<tr><td colspan="4" class="muted">'+esc(msg)+'</td></tr>';
  }
}
if($('#ecoCatalogSearch'))$('#ecoCatalogSearch').oninput=renderEcoCatalog;
if($('#ecoSigFilter'))$('#ecoSigFilter').onchange=renderEcoCatalog;
if($('#ecoTierFilter'))$('#ecoTierFilter').onchange=renderEcoCatalog;
if($('#ecoRefresh'))$('#ecoRefresh').onclick=function(){loadEcosystem();toast('Ecosystem refreshed','ok');};
if($('#ecoRemoteSyncBtn'))$('#ecoRemoteSyncBtn').onclick=async function(){
  const rem=(ECO_STATE.ecosystem&&ECO_STATE.ecosystem.remote)||{};
  const catOn=!!(rem.catalog&&rem.catalog.configured&&rem.catalog.allowed);
  const pkOn=!!(rem.packs&&rem.packs.configured&&rem.packs.allowed);
  if(!catOn&&!pkOn){
    toast('Remote catalogs are disabled. Set catalog.allowRemote=true and catalog.remoteUrl / catalog.packRemoteUrl in marina.config.json first.','warn');
    return;
  }
  const sides=[catOn?'adapter':'',pkOn?'pack':''].filter(Boolean).join(' and ');
  if(!await uiConfirm('Fetch the configured remote '+sides+' catalog'+(catOn&&pkOn?'s':'')+' now? This contacts the configured remote URL'+(catOn&&pkOn?'s':'')+' and refreshes the local cache. Nothing is installed automatically.','Sync remote'))return;
  const btn=$('#ecoRemoteSyncBtn');
  if(btn){btn.disabled=true;btn.textContent='Syncing...';}
  try{
    const jobs=[];
    if(catOn)jobs.push(j('/api/catalog/sync',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(function(r){return {kind:'catalog',res:r};}));
    if(pkOn)jobs.push(j('/api/packs/sync',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(function(r){return {kind:'packs',res:r};}));
    const results=await Promise.all(jobs);
    const problems=[]; const statuses=[];
    results.forEach(function(x){
      const r=x.res||{};
      if(!r.ok)problems.push(x.kind+': '+(r.error||(r.errors||[]).join('; ')||'failed'));
      else statuses.push(x.kind+' '+((r.envelopeSignature&&r.envelopeSignature.status)?r.envelopeSignature.status:'unsigned'));
    });
    if(problems.length)toast('Remote sync: '+problems.join(' | '),'warn');
    else toast('Remote sync complete ('+statuses.join(', ')+')','ok');
    loadEcosystem();
  }catch(err){toast('Remote sync failed: '+err.message,'bad');}
  finally{if(btn){btn.disabled=false;btn.textContent='Sync remote';renderEcosystem();}}
};
if($('#ecoUpgradeAllBtn'))$('#ecoUpgradeAllBtn').onclick=async function(){
  const catUpdates=(ECO_STATE.outdated&&ECO_STATE.outdated.ok&&(ECO_STATE.outdated.outdated||[]))||[];
  const packUpdates=(ECO_STATE.packsOutdated&&ECO_STATE.packsOutdated.ok&&(ECO_STATE.packsOutdated.outdated||[]))||[];
  const ids=catUpdates.map(function(m){return m.id;}).concat(packUpdates.map(function(m){return m.id;}));
  if(!ids.length){toast('No updates available','warn');return;}
  if(!await uiConfirm('Upgrade '+ids.length+' update'+(ids.length===1?'':'s')+' ('+ids.join(', ')+')? Local manifests and packs will be replaced with the remote versions.','Upgrade all'))return;
  const btn=$('#ecoUpgradeAllBtn');
  if(btn){btn.disabled=true;btn.textContent='Upgrading...';}
  try{
    const r=await j('/api/ecosystem/upgrade-all',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({refresh:true})});
    const parts=[];
    if((r.catalog&&r.catalog.updated||[]).length)parts.push('manifests: '+r.catalog.updated.map(function(x){return x.id+' '+(x.from||'')+' -> '+(x.to||'');}).join(', '));
    if((r.packs&&r.packs.updated||[]).length)parts.push('packs: '+r.packs.updated.map(function(x){return x.id+' '+(x.from||'')+' -> '+(x.to||'');}).join(', '));
    const failed=(r.totalFailed||0);
    if(failed)toast('Upgrade all: '+(r.totalUpdated||0)+' updated, '+failed+' failed — '+((r.errors||[]).join(' | ')||'see doctor'),'warn');
    else if(parts.length)toast('Upgrade all complete — '+parts.join('; '),'ok');
    else toast('Upgrade all: nothing changed','warn');
    loadEcosystem();
  }catch(err){toast('Upgrade all failed: '+err.message,'bad');}
  finally{if(btn){btn.textContent='Upgrade all';renderEcosystem();}}
};
function ecoBundleShow(text){
  const out=$('#ecoBundleOut');
  if(out){out.classList.remove('hidden');out.textContent=text;}
}
function ecoBundleReadInput(){
  const t=($('#ecoBundleJson')&&$('#ecoBundleJson').value||'').trim();
  if(!t)throw new Error('Paste bundle JSON first.');
  return JSON.parse(t);
}
if($('#ecoBundleInspectBtn'))$('#ecoBundleInspectBtn').onclick=async function(){
  const msg=$('#ecoBundleMsg');
  let bundle;
  try{bundle=ecoBundleReadInput();}catch(e){if(msg)msg.textContent=e.message;toast('Bundle inspect failed: '+e.message,'bad');return;}
  try{
    const r=await j('/api/bundles/inspect',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({bundle:bundle})});
    const b=r.bundle||{};
    const sig=(r.signature&&r.signature.status)||b.signatureStatus||'unsigned';
    const line=String(b.name||b.id||'bundle')+' v'+String(b.version||'?')+': '+(r.ok?'valid':'INVALID')+' | hash '+(r.hashVerified?'verified':'unverified')+' | signature '+sig;
    if(msg)msg.textContent=line;
    ecoBundleShow(line+'\n\n'+JSON.stringify(r,null,2));
    toast('Bundle: '+(r.ok?'valid':'invalid')+' (signature '+sig+')',r.ok?'ok':'bad');
  }catch(err){if(msg)msg.textContent='Inspect failed: '+err.message;toast('Bundle inspect failed: '+err.message,'bad');}
};
if($('#ecoBundlePreviewBtn'))$('#ecoBundlePreviewBtn').onclick=async function(){
  const msg=$('#ecoBundleMsg');
  let bundle;
  try{bundle=ecoBundleReadInput();}catch(e){if(msg)msg.textContent=e.message;toast('Bundle preview failed: '+e.message,'bad');return;}
  const requireSig=!!($('#ecoBundleRequireSig')&&$('#ecoBundleRequireSig').checked);
  try{
    const r=await j('/api/bundles/import-preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({bundle:bundle,requireSignature:requireSig})});
    const ch=r.changes||{topLevel:[],adapters:[]};
    const lines=[
      'Bundle: '+String((r.bundle&&r.bundle.name)||(r.bundle&&r.bundle.id)||'bundle')+' v'+String((r.bundle&&r.bundle.version)||'?'),
      'Signature: '+String((r.signature&&r.signature.status)||(r.bundle&&r.bundle.signatureStatus)||'unsigned')+' | hash '+(r.verified?'verified':'unverified'),
      'Top-level changes: '+((ch.topLevel||[]).join(', ')||'(none)'),
      'Adapter changes: '+(((ch.adapters||[]).map(function(a){return a.id+':'+a.action;}).join(', '))||'(none)'),
      'Warnings: '+(((r.warnings||[]).join('; '))||'(none)'),
      'Errors: '+(((r.errors||[]).join('; '))||'(none)'),
      '',
      'Dry-run preview only — nothing was written. Apply with: marina bundle import <file> --apply',
    ];
    if(msg)msg.textContent='preview: '+(r.ok?'valid':'invalid');
    ecoBundleShow(lines.join('\n')+'\n\n'+JSON.stringify(r,null,2));
    toast('Bundle import preview: '+(r.ok?'valid':'invalid'),r.ok?'ok':'bad');
  }catch(err){if(msg)msg.textContent='Preview failed: '+err.message;toast('Bundle preview failed: '+err.message,'bad');}
};
if($('#ecoDoctorBtn'))$('#ecoDoctorBtn').onclick=async function(){
  try{
    const r=await j('/api/ecosystem/health');
    const status=(r.summary&&r.summary.status)||'unknown';
    const errs=(r.summary&&r.summary.errors)||0;
    const warns=(r.summary&&r.summary.warnings)||0;
    const subtitle=status==='ok'?'all checks passed':(errs+' error'+(errs===1?'':'s')+' · '+warns+' warning'+(warns===1?'':'s'));
    openPreviewModal('Ecosystem doctor',subtitle,JSON.stringify(r,null,2),'Copy doctor report');
    toast('Ecosystem doctor: '+(status==='ok'?'all checks passed':status),status==='ok'?'ok':(status==='warn'?'warn':'bad'));
  }catch(e){toast('Ecosystem doctor failed: '+e.message,'bad');}
};
if($('#ecoValidateBtn'))$('#ecoValidateBtn').onclick=async function(){
  try{
    const r=await j('/api/catalog/validate');
    const invalid=(r.invalid||[]).length;
    openPreviewModal('Catalog validation',r.ok?'all manifests valid':(invalid+' invalid'),JSON.stringify(r,null,2),'Copy validation report');
    toast('Catalog validation: '+(r.ok?'ok':'issues found'),r.ok?'ok':'warn');
    loadEcosystem();
  }catch(e){toast('Catalog validation failed: '+e.message,'bad');}
};
if($('#ecoCatalogTable'))$('#ecoCatalogTable').addEventListener('click',async function(ev){
  const rm=ev.target.closest('button[data-act="eco-catalog-remove"]');
  if(rm){
    const id=rm.dataset.id;
    if(!await uiConfirm('Remove local catalog manifest '+id+'? The adapter manifest will be deleted from the local catalog. Built-in adapters cannot be removed.','Remove manifest'))return;
    try{
      const r=await j('/api/catalog/'+encodeURIComponent(id)+'/remove',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      toast('Removed local manifest '+r.removed,'ok');
      loadEcosystem();
    }catch(err){toast('Manifest remove failed: '+err.message,'bad');}
    return;
  }
  const inst=ev.target.closest('button[data-act="eco-catalog-install"]');
  if(inst){
    const id=inst.dataset.id;
    if(!await uiConfirm('Install remote adapter manifest '+id+' into the local catalog? It will not be enabled until you enable it in config.','Install manifest'))return;
    try{
      const r=await j('/api/catalog/'+encodeURIComponent(id)+'/install-remote',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      toast('Installed remote manifest '+id+' ('+(r.tier||'')+')','ok');
      loadEcosystem();
    }catch(err){toast('Manifest install failed: '+err.message,'bad');}
    return;
  }
  const up=ev.target.closest('button[data-act="eco-catalog-upgrade"]');
  if(up){
    const id=up.dataset.id;
    const row=((ECO_STATE.outdated&&ECO_STATE.outdated.manifests)||[]).find(function(m){return m.id===id;})||{};
    if(!await uiConfirm('Upgrade adapter manifest '+id+' from '+(row.installed||'current')+' to '+(row.latest||'the remote version')+'? The local manifest will be replaced with the remote version.','Upgrade manifest'))return;
    try{
      const r=await j('/api/catalog/'+encodeURIComponent(id)+'/upgrade',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      if(r.updated)toast('Upgraded manifest '+id+' to '+(r.latest||'remote version'),'ok');
      else toast('Manifest '+id+' is already up to date','ok');
      loadEcosystem();
    }catch(err){toast('Manifest upgrade failed: '+err.message,'bad');}
    return;
  }
  const b=ev.target.closest('button[data-act="eco-catalog-detail"]');
  if(!b)return;
  try{
    const e=await j('/api/catalog/'+encodeURIComponent(b.dataset.id));
    openPreviewModal('Catalog: '+e.id,e.name||'',JSON.stringify(e,null,2),'Copy manifest details');
  }catch(err){toast('Catalog detail failed: '+err.message,'bad');}
});
if($('#ecoRemotePacksTable'))$('#ecoRemotePacksTable').addEventListener('click',async function(ev){
  const b=ev.target.closest('button[data-act="eco-remote-pack-install"]');
  if(!b)return;
  const id=b.dataset.id;
  if(!await uiConfirm('Install remote pack '+id+'? It will be fetched, validated (hash and signatures), and installed into the packs folder.','Install pack'))return;
  try{
    const r=await j('/api/packs/'+encodeURIComponent(id)+'/install-remote',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    toast('Installed remote pack '+id+' v'+(r.version||''),'ok');
    loadEcosystem();
  }catch(err){toast('Remote pack install failed: '+err.message,'bad');}
});
if($('#ecoPacksTable'))$('#ecoPacksTable').addEventListener('click',async function(ev){
  const up=ev.target.closest('button[data-act="eco-pack-upgrade"]');
  if(up){
    const id=up.dataset.id;
    const row=((ECO_STATE.packsOutdated&&ECO_STATE.packsOutdated.packs)||[]).find(function(m){return m.id===id;})||{};
    if(!await uiConfirm('Upgrade pack '+id+' from '+(row.installed||'current')+' to '+(row.latest||'the remote version')+'? Installed skills and prompts will be replaced.','Upgrade pack'))return;
    try{
      const r=await j('/api/packs/'+encodeURIComponent(id)+'/upgrade',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      if(r.updated)toast('Upgraded pack '+id+' to '+(r.latest||r.version||'remote version'),'ok');
      else toast('Pack '+id+' is already up to date','ok');
      loadEcosystem();
    }catch(err){toast('Pack upgrade failed: '+err.message,'bad');}
    return;
  }
  const rm=ev.target.closest('button[data-act="eco-pack-remove"]');
  if(rm){
    const id=rm.dataset.id;
    if(!await uiConfirm('Remove installed pack '+id+'? Its skills and prompts will no longer be available. This cannot be undone.','Remove pack'))return;
    try{
      await j('/api/packs/'+encodeURIComponent(id)+'/remove',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      toast('Pack removed: '+id,'ok');
      loadEcosystem();
    }catch(err){toast('Pack remove failed: '+err.message,'bad');}
    return;
  }
  const b=ev.target.closest('button[data-act="eco-pack-verify"]');
  if(!b)return;
  try{
    const r=await j('/api/packs/'+encodeURIComponent(b.dataset.id));
    const v=r.verification||{};
    openPreviewModal('Pack '+b.dataset.id+' integrity',v.ok?'OK - no drift detected':'DRIFT - attention needed',JSON.stringify(r,null,2),'Copy integrity report');
    toast('Pack '+b.dataset.id+': '+(v.ok?'integrity OK':'drift detected'),v.ok?'ok':'warn');
  }catch(err){toast('Pack verify failed: '+err.message,'bad');}
});
if($('#ecoKeysTable'))$('#ecoKeysTable').addEventListener('click',async function(ev){
  const b=ev.target.closest('button[data-act="eco-key-remove"]');
  if(!b)return;
  const keyId=b.dataset.id;
  if(!await uiConfirm('Stop trusting publisher key '+keyId+'? Artifacts signed with it will verify as untrusted until trusted again.','Remove key'))return;
  try{
    await j('/api/ecosystem/trusted-keys/remove',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({keyId:keyId})});
    toast('Publisher key removed','ok');
    loadEcosystem();
  }catch(err){toast('Key remove failed: '+err.message,'bad');}
});
if($('#ecoKeyAdd'))$('#ecoKeyAdd').onclick=async function(){
  const pem=($('#ecoKeyPem').value||'').trim();
  const name=($('#ecoKeyName').value||'').trim();
  const msg=$('#ecoKeyMsg');
  if(!pem){if(msg)msg.textContent='Paste a public key PEM first.';return;}
  if(!await uiConfirm('Trust this publisher key'+(name?' ('+name+')':'')+'? Artifacts signed with it will verify as trusted.','Trust key'))return;
  try{
    const r=await j('/api/ecosystem/trusted-keys',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({publicKeyPem:pem,name:name})});
    if(msg)msg.textContent='Trusted key '+r.keyId;
    $('#ecoKeyPem').value='';
    toast('Publisher key trusted: '+r.keyId,'ok');
    loadEcosystem();
  }catch(err){if(msg)msg.textContent='Trust failed: '+err.message;toast('Trust key failed: '+err.message,'bad');}
};

/* ---------- Spec Kit ---------- */
async function jSpecKit(path, bodyObj){
  if(bodyObj&&typeof bodyObj.body==='string'&&!bodyObj.step&&!bodyObj.kind&&!bodyObj.status&&!bodyObj.feature&&!bodyObj.title){
    try{bodyObj=JSON.parse(bodyObj.body);}catch(_){/* keep original */}
  }
  const knownRoot=ECO_STATE.specKit&&ECO_STATE.specKit.root;
  if(knownRoot&&bodyObj&&typeof bodyObj==='object'&&bodyObj.projectDir===undefined)bodyObj={...bodyObj,projectDir:knownRoot};
  const sendOnce=function(payload){return j(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});};
  try{
    return await sendOnce(bodyObj);
  }catch(firstErr){
    const msg=String((firstErr&&firstErr.message)||firstErr||'');
    if(!/Confirmation required by Marina policy/.test(msg))throw firstErr;
    // Interactive policy gate: the dashboard button the user just clicked is their confirmation.
    // Retry once with explicit confirm so stale/older page code cannot strand a beginner.
    return sendOnce({...bodyObj,confirm:true});
  }
}
function skFlagBadge(on,label){
  return on?'<span class="badge ok">'+esc(label||'yes')+'</span>':'<span class="badge warn">'+esc(label||'no')+'</span>';
}
function skStatusBadge(status){
  const s=String(status||'todo');
  const cls=s==='done'?'ok':(s==='in_progress'?'warn':(s==='blocked'?'bad':''));
  return '<span class="badge '+cls+'">'+esc(s)+'</span>';
}
function skTaskActions(t){
  const id=esc(t.id);
  const status=String(t.status||'todo');
  const b=[];
  if(status!=='done'){
    if(status==='todo')b.push('<button class="btn-xs" type="button" data-act="sk-task-update" data-task="'+id+'" data-status="in_progress">Start</button>');
    b.push('<button class="btn-xs" type="button" data-act="sk-task-update" data-task="'+id+'" data-status="done">Done</button>');
    if(status!=='blocked')b.push('<button class="btn-xs" type="button" data-act="sk-task-update" data-task="'+id+'" data-status="blocked">Stuck</button>');
  }else{
    b.push('<button class="btn-xs" type="button" data-act="sk-task-update" data-task="'+id+'" data-status="todo">Reopen</button>');
  }
  b.push('<button class="btn-xs danger" type="button" data-act="sk-task-delete" data-task="'+id+'" title="Remove this step from the to-do list">Delete</button>');
  return '<span class="row-actions nowrap">'+b.join('')+'</span>';
}
function renderSpecKitTasks(st){
  const tb=$('#skTasksTable'); const btn=$('#skImplementBtn');
  const active=(st.state||{}).activeFeature||null;
  const tasks=st.activeFeatureTasks||[];
  if(btn){
    btn.disabled=!active||!tasks.length;
    btn.title=!active?'No active feature':(!tasks.length?'No tasks in active feature yet':'Show the next pending task packet with spec/plan context');
  }
  if(!tb)return;
  if(!active){tb.innerHTML='<tr><td colspan="5" class="muted">No active feature. Create a feature spec first.</td></tr>';return;}
  if(!tasks.length){tb.innerHTML='<tr><td colspan="5" class="muted">No tasks in '+esc(active)+' yet. Generate tasks from the feature row.</td></tr>';return;}
  tb.innerHTML=tasks.map(function(t){
    const taskText='<b>'+esc(t.title||'')+'</b>'+(t.acceptance?'<div class="muted small">Acceptance: '+esc(t.acceptance)+'</div>':'')+(t.note?'<div class="muted small">Note: '+esc(t.note)+'</div>':'');
    return '<tr><td><code>'+esc(t.id)+'</code></td><td>'+taskText+'</td><td>'+skStatusBadge(t.status)+'</td><td class="muted">'+esc(t.phase||'-')+'</td><td>'+skTaskActions(t)+'</td></tr>';
  }).join('');
}
async function openSpecKitFile(relPath,title){
  try{
    const r=await j('/api/spec-kit/file?path='+encodeURIComponent(relPath));
    if(!r.ok)throw new Error(r.error||'load failed');
    openPreviewModal(title||relPath,r.path+' · '+String(r.bytes)+' bytes',r.content,'Copy file');
  }catch(e){toast('Spec Kit file failed: '+((e&&e.message)||e),'bad');}
}
function renderSpecKit(st){
  const counts=st.counts||{};
  ECO_STATE.specKit=st;
  const vc=$('#skViewConstitution'); if(vc)vc.disabled=!st.constitution;
  const vb=$('#skViewBugfix'); if(vb)vb.disabled=!(st.state&&st.state.activeBugfix);
  const va=$('#skViewAssessment'); if(va)va.disabled=!(st.state&&st.state.activeAssessment);
  const features=st.features||[];
  const state=st.state||{};
  const active=state.activeFeature||null;
  const initBadge=$('#skInitBadge');
  if(initBadge){
    initBadge.className='badge '+(st.initialized?'ok':'warn');
    initBadge.textContent=st.initialized?'initialized':'not initialized';
  }
  if($('#skConstitution'))$('#skConstitution').textContent=st.constitution?'present':'missing';
  if($('#skSpecDir')){$('#skSpecDir').textContent=st.root||st.rel||'.specify';$('#skSpecDir').title='Spec Kit writes planning files only inside this folder: '+(st.root||'');}
  if($('#skKpiActive'))$('#skKpiActive').textContent=active||'none';
  if($('#skKpiActiveSub'))$('#skKpiActiveSub').textContent=active?('active bugfix: '+(state.activeBugfix||'none')+' · assessment: '+(state.activeAssessment||'none')):'no active feature';
  if($('#skKpiFeatures'))$('#skKpiFeatures').textContent=counts.features!=null?counts.features:features.length;
  let done=0; let total=0;
  features.forEach(function(f){done+=Number(f.tasksDone||0);total+=Number(f.tasks||0);});
  if($('#skKpiTasks'))$('#skKpiTasks').textContent=total?done+'/'+total:'0';
  if($('#skKpiTasksSub'))$('#skKpiTasksSub').textContent=total?(Math.round(done*100/total)+'% complete'):'across features';
  if($('#skKpiOther'))$('#skKpiOther').textContent=(counts.bugfixes||0)+' / '+(counts.assessments||0);
  if($('#skKpiOtherSub'))$('#skKpiOtherSub').textContent='bugfixes / assessments';
  if($('#skFeaturesBadge'))$('#skFeaturesBadge').textContent=features.length+' feature'+(features.length===1?'':'s');
  const tb=$('#skFeaturesTable');
  if(tb){
    if(!features.length){
      tb.innerHTML='<tr><td colspan="7" class="muted">'+(st.initialized?'No feature specs yet. Create one with the spec_kit_specify tool.':'Workspace not initialized. Run spec_kit_init to create .specify/ state, templates and workflows.')+'</td></tr>';
    }else{
      tb.innerHTML=features.map(function(f){
        const pct=f.tasks?Math.round(Number(f.tasksDone||0)*100/Number(f.tasks)):0;
        const taskCell='<div>'+esc(String(f.tasksDone||0))+'/'+esc(String(f.tasks||0))+' done ('+pct+'%)</div><div class="bar" style="margin-top:4px"><div class="bar-fill" style="width:'+pct+'%"></div></div>';
        let action='';
        if(!f.plan)action='<button class="btn-xs" type="button" data-act="sk-advance" data-step="plan" data-feature="'+esc(f.id)+'">Write plan</button>';
        else if(!f.tasks)action='<button class="btn-xs" type="button" data-act="sk-advance" data-step="tasks" data-feature="'+esc(f.id)+'">Make task list</button>';
        else action='<button class="btn-xs" type="button" data-act="sk-advance" data-step="analyze" data-feature="'+esc(f.id)+'">Check quality</button><button class="btn-xs" type="button" data-act="sk-next-task" data-feature="'+esc(f.id)+'" title="Show the next step to work on">Next task</button>';
        if(f.spec)action+='<button class="btn-xs" type="button" data-act="sk-view-file" data-path=".specify/specs/'+esc(f.id)+'/spec.md" title="Read the written description (spec.md)">Read</button>';
        if(f.id!==active)action+='<button class="btn-xs" type="button" data-act="sk-activate" data-feature="'+esc(f.id)+'" title="Work on this feature">Work on this</button>';
        action+='<button class="btn-xs danger" type="button" data-act="sk-delete-feature" data-feature="'+esc(f.id)+'" title="Delete this feature plan (spec, plan, tasks)">Delete</button>';
        action='<span class="row-actions nowrap">'+action+'</span>';
        return '<tr><td><b>'+esc(f.id)+'</b>'+(f.id===active?' <span class="badge ok">active</span>':'')+'<div class="muted small">'+esc(f.directory||'')+'</div></td>'
          +'<td>'+skFlagBadge(f.spec)+'</td>'
          +'<td>'+skFlagBadge(f.plan)+'</td>'
          +'<td>'+taskCell+'</td>'
          +'<td>'+skFlagBadge(f.clarifications)+'</td>'
          +'<td>'+esc(String(f.checklists||0))+'</td>'
          +'<td>'+action+'</td></tr>';
      }).join('');
    }
  }
  const na=$('#skNextActions');
  if(na){
    const actions=st.nextActions||[];
    na.innerHTML=actions.length?actions.map(function(a){return '<button class="chip" type="button" data-act="sk-next" data-tool="'+esc(a)+'" title="Open in Tools &amp; playground"><span class="chip-dot"></span>'+esc(a)+'</button>';}).join(''):'<span class="muted small">No suggested next steps.</span>';
  }
  renderSpecKitTasks(st);
  renderSpecKitDossiers(st);
  renderSpecKitGuide(st);
}
function skDossierOptions(list,cur){
  const has=cur&&list.indexOf(cur)>=0;
  let h=has?'':'<option value="">(not set)</option>';
  h+=list.map(function(v){return '<option value="'+esc(v)+'"'+(v===cur?' selected':'')+'>'+esc(v)+'</option>';}).join('');
  return h;
}
function renderSpecKitDossiers(st){
  const bf=st.bugfixes||[];
  const as=st.assessments||[];
  const ds=st.state||{};
  const activeBf=ds.activeBugfix||null;
  const activeAs=ds.activeAssessment||null;
  const BUG_STATUSES=['Investigation','Fixing','Verification','Resolved','Closed'];
  const DECISIONS=['go','clarify','stop'];
  if($('#skBugfixBadge'))$('#skBugfixBadge').textContent=bf.length+' dossier'+(bf.length===1?'':'s');
  if($('#skAssessBadge'))$('#skAssessBadge').textContent=as.length+' assessment'+(as.length===1?'':'s');
  const bt=$('#skBugfixesTable');
  if(bt){
    bt.innerHTML=bf.length?bf.map(function(b){
      const title=String(b.title||b.id||'').replace(/^Bug Fix:\s*/,'');
      const isActive=b.id===activeBf;
      return '<tr><td><b>'+esc(b.id)+'</b>'+(isActive?' <span class="badge ok">active</span>':'')+'</td><td>'+esc(title)+'</td>'
        +'<td><select data-act="sk-dossier-field" data-kind="bugfix" data-id="'+esc(b.id)+'" aria-label="Bugfix status" style="padding:2px 4px;font-size:11.5px">'+skDossierOptions(BUG_STATUSES,b.status||'')+'</select></td>'
        +'<td><span class="row-actions nowrap">'
        +'<button class="btn-xs" type="button" data-act="sk-view-file" data-path=".specify/bugfixes/'+esc(b.id)+'/fix.md" title="View fix.md">View</button>'
        +(isActive?'':'<button class="btn-xs" type="button" data-act="sk-dossier-activate" data-kind="bugfix" data-id="'+esc(b.id)+'" title="Work on this bugfix dossier">Work on this</button>')
        +'<button class="btn-xs danger" type="button" data-act="sk-dossier-delete" data-kind="bugfix" data-id="'+esc(b.id)+'" title="Delete this bugfix dossier">Delete</button>'
        +'</span></td></tr>';
    }).join(''):'<tr><td colspan="4" class="muted">No bugfix dossiers yet. Create one above or with spec_kit_bugfix.</td></tr>';
  }
  const at=$('#skAssessmentsTable');
  if(at){
    at.innerHTML=as.length?as.map(function(a){
      const title=String(a.title||a.id||'').replace(/^Idea Assessment:\s*/,'');
      const isActive=a.id===activeAs;
      return '<tr><td><b>'+esc(a.id)+'</b>'+(isActive?' <span class="badge ok">active</span>':'')+'</td><td>'+esc(title)+'</td>'
        +'<td><select data-act="sk-dossier-field" data-kind="assessment" data-id="'+esc(a.id)+'" aria-label="Assessment decision" style="padding:2px 4px;font-size:11.5px">'+skDossierOptions(DECISIONS,a.decision||'')+'</select></td>'
        +'<td><span class="row-actions nowrap">'
        +'<button class="btn-xs" type="button" data-act="sk-view-file" data-path=".specify/assessments/'+esc(a.id)+'/assessment.md" title="View assessment.md">View</button>'
        +(isActive?'':'<button class="btn-xs" type="button" data-act="sk-dossier-activate" data-kind="assessment" data-id="'+esc(a.id)+'" title="Work on this idea assessment">Work on this</button>')
        +'<button class="btn-xs danger" type="button" data-act="sk-dossier-delete" data-kind="assessment" data-id="'+esc(a.id)+'" title="Delete this idea assessment">Delete</button>'
        +'</span></td></tr>';
    }).join(''):'<tr><td colspan="4" class="muted">No assessments yet. Create one above or with spec_kit_assess.</td></tr>';
  }
}
async function skDossierFieldChange(sel){
  const kind=String(sel.dataset.kind||''); const id=String(sel.dataset.id||''); const val=String(sel.value||'');
  if(!kind||!id)return;
  if(!val){loadSpecKit();return;}
  const what=kind==='bugfix'?'status':'decision';
  if(!await uiConfirm('Update '+kind+' '+id+' '+what+' to "'+val+'"? This rewrites its dossier file under .specify/.','Update '+what)){loadSpecKit();return;}
  sel.disabled=true;
  try{
    const body={kind:kind,id:id,confirm:true};
    if(kind==='bugfix')body.status=val;else body.decision=val;
    const r=await jSpecKit('/api/spec-kit/dossier-update',body);
    if(!r.ok)throw new Error(r.error||'update failed');
    toast('Updated '+kind+' '+id+': '+val,'ok');
    loadSpecKit();
  }catch(err){toast('Update failed: '+err.message,'bad');sel.disabled=false;loadSpecKit();}
}
async function skDossierTableClick(ev){
  const act=ev.target.closest('button[data-act="sk-dossier-activate"]');
  if(act){
    const kind=String(act.dataset.kind||''); const id=String(act.dataset.id||'');
    if(!kind||!id)return;
    if(!await uiConfirm('Make '+kind+' '+id+' the active '+(kind==='bugfix'?'bugfix dossier':'idea assessment')+'? The header quick button and suggestions will follow it.','Work on this'))return;
    act.disabled=true;
    try{
      const r=await jSpecKit('/api/spec-kit/active',{kind:kind,id:id});
      if(!r.ok)throw new Error(r.error||'activate failed');
      toast('Active '+kind+' set to '+id,'ok');
      loadSpecKit();
    }catch(err){toast('Activate failed: '+err.message,'bad');act.disabled=false;}
    return;
  }
  const del=ev.target.closest('button[data-act="sk-dossier-delete"]');
  if(del){
    const kind=String(del.dataset.kind||''); const id=String(del.dataset.id||'');
    if(!kind||!id)return;
    if(!await uiConfirm('Delete '+kind+' '+id+'? This permanently removes its folder under .specify/. Your app code is not touched.','Delete dossier'))return;
    del.disabled=true;
    try{
      const r=await jSpecKit('/api/spec-kit/dossier-delete',{kind:kind,id:id,confirm:true});
      if(!r.ok)throw new Error(r.error||'delete failed');
      toast('Deleted '+kind+' '+id,'ok');
      loadSpecKit();
    }catch(err){toast('Delete failed: '+err.message,'bad');del.disabled=false;}
  }
}
function skPopulateProjectSel(d){
  const sel=$('#skProjectSel'); if(!sel)return;
  const list=(d&&d.projects)||[];
  const active=String((d&&d.active)||'');
  const activeLow=active.toLowerCase();
  const isAct=function(p){return !!p.active||String(p.path||'').toLowerCase()===activeLow;};
  let opts=list.map(function(p){
    return '<option value="'+esc(p.path)+'">'+esc(String(p.name||p.path)+' - '+String(p.path||'')+(isAct(p)?' (active)':''))+'</option>';
  }).join('');
  if(active&&!list.some(function(p){return String(p.path||'').toLowerCase()===activeLow;})){
    opts='<option value="'+esc(active)+'">'+esc(active+' (active)')+'</option>'+opts;
  }
  sel.innerHTML=opts||'<option value="">(no registered projects)</option>';
  sel.disabled=!opts;
  const hit=list.find(function(p){return String(p.path||'').toLowerCase()===activeLow;});
  if(hit)sel.value=hit.path;
  else if(active)sel.value=active;
}
async function loadSpecKitProjects(){
  try{const d=await j('/api/projects');skPopulateProjectSel(d);return d;}catch(_){return null;}
}
function renderSpecKitUnavailable(msg){
  ECO_STATE.specKit=null;
  const note=String(msg||'Spec Kit is not available for this project.');
  if($('#skInitBadge')){$('#skInitBadge').className='badge warn';$('#skInitBadge').textContent='not available';}
  if($('#skConstitution'))$('#skConstitution').textContent='-';
  if($('#skSpecDir'))$('#skSpecDir').textContent='-';
  if($('#skKpiActive'))$('#skKpiActive').textContent='none';
  if($('#skKpiActiveSub'))$('#skKpiActiveSub').textContent=note;
  if($('#skKpiFeatures'))$('#skKpiFeatures').textContent='0';
  if($('#skKpiTasks'))$('#skKpiTasks').textContent='0';
  if($('#skKpiTasksSub'))$('#skKpiTasksSub').textContent='across features';
  if($('#skKpiOther'))$('#skKpiOther').textContent='0 / 0';
  if($('#skKpiOtherSub'))$('#skKpiOtherSub').textContent='bugfixes / assessments';
  if($('#skFeaturesBadge'))$('#skFeaturesBadge').textContent='0 features';
  if($('#skBugfixBadge'))$('#skBugfixBadge').textContent='0 dossiers';
  if($('#skAssessBadge'))$('#skAssessBadge').textContent='0 assessments';
  [['#skFeaturesTable',7],['#skTasksTable',5],['#skBugfixesTable',4],['#skAssessmentsTable',4]].forEach(function(r){
    const el=$(r[0]); if(el)el.innerHTML='<tr><td colspan="'+r[1]+'" class="muted">'+esc(note)+'</td></tr>';
  });
  if($('#skGuideTitle'))$('#skGuideTitle').textContent='Spec Kit is not available for this project';
  if($('#skGuideText'))$('#skGuideText').textContent=note;
  if($('#skGuideBadge')){$('#skGuideBadge').className='badge warn';$('#skGuideBadge').textContent='off';}
  if($('#skSetupBtn'))$('#skSetupBtn').classList.add('hidden');
  [1,2,3].forEach(function(n){const el=$('#skStep'+n); if(el){el.classList.remove('chip-on');el.style.opacity='0.65';}});
  if($('#skNextActions'))$('#skNextActions').innerHTML='<span class="muted small">'+esc(note)+'</span>';
  if($('#skImplementBtn'))$('#skImplementBtn').disabled=true;
  ['#skViewConstitution','#skViewBugfix','#skViewAssessment'].forEach(function(sel){const el=$(sel);if(el)el.disabled=true;});
}
async function loadSpecKit(){
  const tb=$('#skFeaturesTable');
  try{
    await loadSpecKitProjects();
    const st=await j('/api/spec-kit/status');
    if(st.enabled===false){
      renderSpecKitUnavailable(st.error||'Spec Kit adapter is not enabled in this project.');
      return st;
    }
    if(!st.ok)throw new Error(st.error||'Spec Kit status failed');
    renderSpecKit(st);
    return st;
  }catch(e){
    renderSpecKitUnavailable('Spec Kit load failed: '+e.message);
    return null;
  }
}
if($('#skQuickCreate'))$('#skQuickCreate').onclick=async function(){
  const msg=$('#skQuickMsg');
  const kind=($('#skQuickKind')&&$('#skQuickKind').value)||'feature';
  const title=($('#skQuickTitle')&&$('#skQuickTitle').value||'').trim();
  if(!title){if(msg)msg.textContent='Type a title first.';return;}
  const label=kind==='feature'?'feature':(kind==='bugfix'?'bug fix':'idea check');
  if(!await uiConfirm('Create '+label+' "'+title+'" under .specify/? It will become the active '+kind+'.','Create'))return;
  const btn=$('#skQuickCreate');
  if(btn)btn.disabled=true;
  try{
    const cur=ECO_STATE.specKit;
    if(!cur||!cur.initialized){
      const ir=await jSpecKit('/api/spec-kit/init',{confirm:true});
      if(!ir.ok)throw new Error(ir.error||'setup failed');
    }
    const r=await jSpecKit('/api/spec-kit/create',{kind:kind,title:title,confirm:true});
    if(!r.ok)throw new Error(r.error||'create failed');
    const created=r.feature||r.bugfix||r.assessment||r.id||'';
    const line='Created '+label+(created?' '+created:'');
    if(msg)msg.textContent=line;
    toast(line,'ok');
    if($('#skQuickTitle'))$('#skQuickTitle').value='';
    await loadSpecKit();
  }catch(err){if(msg)msg.textContent='Create failed: '+err.message;toast('Spec Kit create failed: '+err.message,'bad');}
  finally{if(btn)btn.disabled=false;}
};
if($('#skFeaturesTable'))$('#skFeaturesTable').addEventListener('click',async function(ev){
  const nt=ev.target.closest('button[data-act="sk-next-task"]');
  if(nt){
    const fid=nt.dataset.feature;
    if(!await uiConfirm('Show the next task packet for '+fid+'? This is read-only and does not change task statuses.','Next task'))return;
    nt.disabled=true;
    try{ await skShowNextTask(fid); }
    catch(err){toast('Next task failed: '+err.message,'bad');nt.disabled=false;}
    return;
  }
  const act=ev.target.closest('button[data-act="sk-activate"]');
  if(act){
    const id=act.dataset.feature;
    if(!await uiConfirm('Make feature '+id+' the active Spec Kit feature? Task board and next-step suggestions will follow it.','Activate feature'))return;
    act.disabled=true;
    try{
      const r=await j('/api/spec-kit/active',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({feature:id})});
      if(!r.ok)throw new Error(r.error||'activate failed');
      toast('Active feature set to '+id,'ok');
      loadSpecKit();
    }catch(err){toast('Activate failed: '+err.message,'bad');act.disabled=false;}
    return;
  }
  const b=ev.target.closest('button[data-act="sk-advance"]');
  if(!b)return;
  const step=b.dataset.step||'';
  const feature=b.dataset.feature||'';
  const label=step==='plan'?'Write plan':(step==='tasks'?'Make task list':(step==='checklist'?'Generate checklist':'Check quality'));
  if(!await uiConfirm(label+' for feature '+feature+'? This runs spec_kit_'+step+' in the workspace.','Run step'))return;
  b.disabled=true;
  try{
    const r=await jSpecKit('/api/spec-kit/advance',{step:step,feature:feature,confirm:true});
    if(!r.ok)throw new Error(r.error||'advance failed');
    if(step==='analyze'){
      const score=r.score!=null?r.score:'-';
      const lines=['Analysis: '+feature,'Score: '+String(score)+' | Passed: '+String(r.passed!=null?r.passed:'-'),'Findings: '+String(((r.findings||[]).length)),'','This check only reads your files — the table does not change. Next: click Next task (or Next task packet by the to-do list), then Start the step and click Done when finished.'];
      openPreviewModal('Quality check: '+feature,lines.join(' · '),JSON.stringify(r,null,2),'Copy analysis report');
      const am=$('#skAnalyzeMsg');
      if(am)am.textContent='Quality check passed (score '+score+'). Next: Next task → Start → Done in the to-do list.';
      toast('Quality check passed (score '+score+'). Next: Next task','ok');
    }else{
      toast(label+' complete for '+feature,'ok');
    }
    loadSpecKit();
  }catch(err){toast('Spec Kit advance failed: '+err.message,'bad');b.disabled=false;}
});
if($('#skTasksTable'))$('#skTasksTable').addEventListener('click',async function(ev){
  const del=ev.target.closest('button[data-act="sk-task-delete"]');
  if(del){
    const id=del.dataset.task; const msg=$('#skTaskMsg');
    if(!await uiConfirm('Delete step '+id+' from your to-do list? This removes it permanently. Other steps keep their numbers.','Delete step'))return;
    del.disabled=true;
    try{
      const r=await jSpecKit('/api/spec-kit/task-update',{taskId:id,status:'deleted',confirm:true});
      if(!r.ok)throw new Error(r.error||'delete failed');
      if(msg)msg.textContent='Deleted step '+id+'. '+(r.progress?('Progress: '+r.progress.done+'/'+r.progress.total+' done.'):'');
      toast('Deleted step '+id,'ok');
      loadSpecKit();
    }catch(err){if(msg)msg.textContent='Delete failed: '+err.message;toast('Delete step failed: '+err.message,'bad');del.disabled=false;}
    return;
  }
  const b=ev.target.closest('button[data-act="sk-task-update"]');
  if(!b)return;
  const id=b.dataset.task; const status=b.dataset.status; const msg=$('#skTaskMsg');
  b.disabled=true;
  try{
    const r=await jSpecKit('/api/spec-kit/task-update',{taskId:id,status:status,confirm:true});
    if(!r.ok)throw new Error(r.error||'update failed');
    if(msg)msg.textContent='Task '+id+' -> '+status;
    toast('Task '+id+' set to '+status,'ok');
    loadSpecKit();
  }catch(err){if(msg)msg.textContent='Task update failed: '+err.message;toast('Task update failed: '+err.message,'bad');b.disabled=false;}
});
async function skShowNextTask(feature){
  const body={limit:1,markInProgress:false,confirm:true};
  if(feature)body.feature=feature;
  const r=await jSpecKit('/api/spec-kit/implement', body);
  if(!r.ok)throw new Error(r.error||'implement failed');
  const next=(r.nextTasks||[])[0];
  const subtitle=next?('next: '+next.id+' — '+next.title):(r.complete?'all tasks done':'no pending tasks');
  const hint=next?('Next: in Your to-do list click Start on '+next.id+', do the work, then click Done.'):'Next: create tasks or start a new feature above.';
  openPreviewModal('Next task packet',subtitle+' · '+hint,JSON.stringify(r,null,2),'Copy task packet');
  const msg=$('#skTaskMsg');
  if(msg)msg.textContent=next?('Next: '+next.id+' — '+next.title):(r.complete?'All tasks done':'No pending tasks');
  toast('Next task packet ready — '+subtitle,'ok');
  loadSpecKit();
}
if($('#skImplementBtn'))$('#skImplementBtn').onclick=async function(){
  const msg=$('#skTaskMsg');
  if(!await uiConfirm('Build the next task packet for the active feature? This is read-only and does not change task statuses.','Next task packet'))return;
  const btn=$('#skImplementBtn'); if(btn)btn.disabled=true;
  try{
    await skShowNextTask('');
  }catch(err){if(msg)msg.textContent='Task packet failed: '+err.message;toast('Task packet failed: '+err.message,'bad');}
  finally{if(btn)btn.disabled=false;}
};
function skPlainToolLabel(tool){
  const map={
    spec_kit_init:'Set up Spec Kit',
    spec_kit_constitution:'Add your rules (constitution)',
    spec_kit_specify:'Describe your feature',
    spec_kit_plan:'Write the plan',
    spec_kit_tasks:'Make the to-do list',
    spec_kit_analyze:'Check quality',
    spec_kit_bugfix:'Report a bug',
    spec_kit_assess:'Check an idea',
  };
  return map[tool]||tool;
}
function renderSpecKitGuide(st){
  const titleEl=$('#skGuideTitle'); const textEl=$('#skGuideText'); const badge=$('#skGuideBadge'); const setup=$('#skSetupBtn');
  const steps=[1,2,3].map(function(n){return $('#skStep'+n);});
  function setStep(n,state){
    const el=steps[n-1]; if(!el)return;
    el.classList.toggle('chip-on',state==='done'||state==='current');
    el.style.opacity=state==='todo'?'0.65':'1';
    if(state==='done')el.title='Done';
    else if(state==='current')el.title='You are here';
    else el.title='Next';
  }
  const feat=(st.features||[]).find(function(f){return f.id===(st.state&&st.state.activeFeature);})||null;
  const taskTotal=(st.activeFeatureTasks||[]).length;
  const taskDone=(st.activeFeatureTasks||[]).filter(function(t){return t.status==='done';}).length;
  let phase=1; let heading='How it works'; let text='';
  if(!st.initialized){
    phase=1; heading='Start here — set up Spec Kit (one click)';
    text='Nothing is set up yet. Click “Set up Spec Kit” to create the planning folder (.specify). It only adds simple planning files — no code changes.';
  }else if(!feat){
    phase=1; heading='Describe what you want to build';
    text='Use “Start something new” below: type a short title (for example: Add invoice reminder emails) and click Create. Spec Kit writes a short description you can read.';
  }else if(!feat.plan){
    phase=2; heading='You described it — now write the plan';
    text='Your feature “'+feat.id+'” has a written description. Click “Write plan” in its row to explain how it will be built, in simple steps.';
  }else if(!feat.tasks){
    phase=2; heading='Plan ready — make your to-do list';
    text='Click “Make task list” in the feature row. You will get small steps (tasks) you can tick off one by one below.';
  }else if(taskTotal>0&&taskDone>=taskTotal){
    phase=3; heading='All steps done — nice work';
    text='Every step for “'+feat.id+'” is done. You can start a new feature above, or ask your agent to build the steps in order.';
  }else{
    phase=3; heading='Ready to build — tick steps off';
    text='In your feature row click “Next task” to see the next step. Then in “Your to-do list” below click Start, do the work (with your coding agent if you like), and click Done. The numbers above update automatically. “Check quality” only reads your files to check them — it does not change the table.';
  }
  if(titleEl)titleEl.textContent=heading;
  if(textEl)textEl.textContent=text;
  const td=$('#skTargetDir'); if(td)td.textContent=st.root||'unknown project folder';
  if(badge){badge.className='badge '+(phase===3?'ok':(phase===2?'warn':''));badge.textContent='step '+phase+' of 3';}
  setStep(1,!st.initialized?'current':(feat?'done':'todo'));
  setStep(2,!feat?'todo':(!feat.plan||!feat.tasks)?'current':(taskTotal>0&&taskDone>=taskTotal?'done':(feat.tasks?'done':'todo')));
  setStep(3,feat&&feat.tasks?(taskTotal>0&&taskDone>=taskTotal?'done':'current'):'todo');
  if(setup)setup.classList.toggle('hidden',!!st.initialized);
  const na=$('#skNextActions');
  if(na){
    const actions=st.nextActions||[];
    na.innerHTML=actions.length?actions.map(function(a){return '<button class="chip" type="button" data-act="sk-next" data-tool="'+esc(a)+'" title="Open '+esc(a)+' in Tools &amp; playground"><span class="chip-dot"></span>'+esc(skPlainToolLabel(a))+'</button>';}).join(''):'<span class="muted small">No suggested next steps.</span>';
  }
}
if($('#skSetupBtn'))$('#skSetupBtn').onclick=async function(){
  if(!await uiConfirm('Set up Spec Kit in this project? It creates a .specify folder with simple planning files. It does not change your code.','Set up Spec Kit'))return;
  const btn=$('#skSetupBtn'); if(btn)btn.disabled=true;
  try{
    const r=await jSpecKit('/api/spec-kit/init',{confirm:true});
    if(!r.ok)throw new Error(r.error||'setup failed');
    toast('Spec Kit is set up. Now describe your first feature below.','ok');
    loadSpecKit();
  }catch(err){toast('Setup failed: '+err.message,'bad');if(btn)btn.disabled=false;}
};
if($('#skFeaturesTable'))$('#skFeaturesTable').addEventListener('click',async function(ev){
  const del=ev.target.closest('button[data-act="sk-delete-feature"]');
  if(!del)return;
  const id=del.dataset.feature;
  if(!await uiConfirm('Delete feature "'+id+'" and all its planning files (description, plan, to-do list)? This cannot be undone. Your app code is not touched.','Delete feature'))return;
  del.disabled=true;
  try{
    const r=await jSpecKit('/api/spec-kit/delete-feature',{feature:id,confirm:true});
    if(!r.ok)throw new Error(r.error||'delete failed');
    toast('Deleted feature '+id,'ok');
    loadSpecKit();
  }catch(err){toast('Delete failed: '+err.message,'bad');del.disabled=false;}
});
if($('#skProjectSel'))$('#skProjectSel').addEventListener('change',async function(ev){
  const sel=ev.target; const want=String(sel.value||''); if(!want)return;
  const opt=sel.options[sel.selectedIndex]; const label=opt?opt.textContent:want;
  if(!await uiConfirm('Switch Marina active project to "'+label+'"? Spec Kit will read and write only the .specify planning files for that project.','Switch project')){await loadSpecKitProjects();return;}
  sel.disabled=true;
  try{
    const r=await j('/api/projects/switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:want})});
    ECO_STATE.specKit=null;
    toast('Project switched - Spec Kit now follows '+((r&&r.project&&r.project.name)||want),'ok');
    await refresh();
    await loadSpecKit();
  }catch(err){toast('Project switch failed: '+err.message,'bad');sel.disabled=false;await loadSpecKitProjects();}
});
async function loadSpecKitLive(){
  if(typeof SERVER_STOPPED!=='undefined'&&SERVER_STOPPED)return;
  if(document.hidden)return;
  const sec=$('#sec-spec-kit'); if(!sec)return;
  try{const rc=sec.getBoundingClientRect(); if(rc.bottom<0||rc.top>window.innerHeight)return;}catch(_){/* keep going */}
  const ae=document.activeElement;
  if(ae&&ae.closest&&ae.closest('#sec-spec-kit'))return;
  try{
    const st=await j('/api/spec-kit/status');
    if(st&&st.enabled!==false&&st.ok)renderSpecKit(st);
  }catch(_){/* keep the last view */}
}
if(typeof setInterval==='function')setInterval(loadSpecKitLive,5000);
if($('#skRefresh'))$('#skRefresh').onclick=function(){loadSpecKit();toast('Spec Kit refreshed','ok');};
if($('#skOpenTool'))$('#skOpenTool').onclick=function(){openStartTool('spec_kit_status');};
if($('#skViewConstitution'))$('#skViewConstitution').onclick=function(){openSpecKitFile('.specify/memory/constitution.md','Project constitution');};
if($('#skViewBugfix'))$('#skViewBugfix').onclick=function(){
  const st=ECO_STATE.specKit||{}; const id=st.state&&st.state.activeBugfix;
  if(!id){toast('No active bugfix dossier yet','warn');return;}
  openSpecKitFile('.specify/bugfixes/'+id+'/fix.md','Active bugfix: '+id);
};
if($('#skViewAssessment'))$('#skViewAssessment').onclick=function(){
  const st=ECO_STATE.specKit||{}; const id=st.state&&st.state.activeAssessment;
  if(!id){toast('No active idea assessment yet','warn');return;}
  openSpecKitFile('.specify/assessments/'+id+'/assessment.md','Active assessment: '+id);
};
document.addEventListener('click',function(ev){
  const v=ev.target&&ev.target.closest?ev.target.closest('button[data-act="sk-view-file"]'):null;
  if(!v)return;
  const p=String(v.dataset.path||'');
  const title=p?p.split('/').pop():'Spec Kit file';
  openSpecKitFile(p,title);
});
if($('#skNextActions'))$('#skNextActions').addEventListener('click',function(ev){
  const b=ev.target.closest('button[data-act="sk-next"]');
  if(!b)return;
  openStartTool(b.dataset.tool);
});
['#skBugfixesTable','#skAssessmentsTable'].forEach(function(sel){
  const tb=$(sel); if(!tb)return;
  tb.addEventListener('click',async function(ev){
    if(ev.target.closest('button[data-act="sk-dossier-activate"],button[data-act="sk-dossier-delete"]'))await skDossierTableClick(ev);
  });
  tb.addEventListener('change',async function(ev){
    const s=ev.target.closest('select[data-act="sk-dossier-field"]');
    if(s)await skDossierFieldChange(s);
  });
});

async function refresh(){
  if(SERVER_STOPPED) return;
  const btn=$('#refresh');if(btn){btn.classList.add('spinning');btn.disabled=true;}
  try{
    await loadStatus();
    await Promise.allSettled([loadMemory(),loadProjectMemories(),loadAppSettings(),loadAppCommands(),loadToolUsage(),loadExecutions(),loadProjects(),loadModesContexts(),loadToolToggles(),loadTools(),loadAudit(),loadPolicy(),loadEnv(),loadConfigView(),loadResourcesPrompts(),loadLspPage(),loadStartInfo(),loadAdvancedStatsSection(),loadEcosystem(),loadSpecKit()]);
    if($('#kpiTools'))$('#kpiTools').textContent=TOOLS.length;
  }catch(e){const out=$('#callOut'); if(out) out.textContent='Refresh failed: '+e.message;toast('Refresh failed: '+e.message,'bad');}
  finally{if(btn){btn.classList.remove('spinning');btn.disabled=false;}}
}
$('#saveSecrets').onclick=async()=>{
  const files=$('#secretFilesBox').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  try{const d=await j('/api/config/secrets',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({files})});
    $('#secretsMsg').textContent='Saved ('+d.files.length+' file'+(d.files.length===1?'':'s')+').';toast('Secret files saved','ok');loadEnv();loadConfigView();
  }catch(e){$('#secretsMsg').textContent='Save failed: '+e.message;}
};
$('#refresh').onclick=refresh;
$('#toolSel').onchange=resetPlaygroundForTool;
$('#toolFilter').oninput=renderTools;
$('#auditFilter').oninput=renderAudit;$('#auditStatus').onchange=renderAudit;
$('#appCommandsSearch').oninput=renderAppCommands;
$('#appCommandsReset').onclick=async function(){
  if(!await uiConfirm('Reset commands to default? Only the most important commands will be active; all others move to Available to add (left box).'))return;
  try{const d=await j('/api/app-commands/reset-default',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});toast('Commands reset to default ('+d.visible+' most important active)'+(d.persisted===false?' (session only — no config file)':''),'ok');loadAppCommands();}
  catch(e){toast('Reset failed: '+e.message,'bad');}
};
$('#appCommandsBody').addEventListener('click',async function(ev){const vw=ev.target.closest('button[data-cmd-view]');if(vw){const p=findCommandPrompt(vw.dataset.cmdView,vw.dataset.cmdAdapter);if(p){APP_COMMANDS_SELECTED[p.adapter]=p.name;renderAppCommands();openCommandDetails(p);}return;}const pick=ev.target.closest('tr[data-cmd-pick]');if(pick&&!ev.target.closest('button')){APP_COMMANDS_SELECTED[pick.dataset.cmdAdapter]=pick.dataset.cmdPick;const p=findCommandPrompt(pick.dataset.cmdPick,pick.dataset.cmdAdapter);renderAppCommands();if(p)openCommandDetails(p);return;}const b=ev.target.closest('button[data-cmd-toggle]');if(!b)return;const enabled=b.dataset.enabled==='true';const name=b.dataset.cmdToggle;if(!enabled&&!await uiConfirm('Hide command /marina:'+name+'? It will disappear from OpenCode / commands after you reconnect the marina MCP.'))return;try{const r=await j('/api/app-commands/toggle',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name,enabled:enabled})});toast((enabled?('Command shown: /marina:'+name):('Command hidden: /marina:'+name))+(r.persisted===false?' (session only — no config file)':''),'ok');loadAppCommands();}catch(e){toast('Toggle failed: '+e.message,'bad');}});
$('#exampleBtn').onclick=fillExample;
$('#copyOutBtn').onclick=function(){copyText($('#callOut').textContent,'Output copied');};
$('#copyConfigBtn').onclick=function(){copyText($('#configView').textContent,'Config JSON copied');};
$('#dlConfig').onclick=()=>{try{const blob=new Blob([JSON.stringify(CONFIG_OBJ,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='marina.config.redacted.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);toast('Redacted config downloaded','ok');}catch(e){$('#secretsMsg').textContent='Download failed: '+e.message;}};
$('#tglFilter').oninput=function(){TGL_PAGE=1;renderToolToggles();};
$('#tglScope').onchange=function(){TGL_PAGE=1;renderToolToggles();};
$('#tglAuditBtn').onclick=openCatalogAudit;
$('#tglPager').addEventListener('click',function(ev){const b=ev.target.closest('button[data-act="tgl-page"]');if(!b||b.disabled)return;const pg=Number(b.dataset.page);if(Number.isFinite(pg)&&pg>=1){TGL_PAGE=pg;renderToolToggles();}});
$('#tglList').addEventListener('change',async(ev)=>{const cb=ev.target.closest('input[data-act="tool-tgl"]');if(!cb)return;try{const d=await j('/api/tools/toggle',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tool:cb.dataset.tool,enabled:cb.checked})});ALLTOOLS=d.tools||[];renderToolToggles();toast('Tool '+(cb.checked?'enabled':'disabled')+': '+cb.dataset.tool,'ok');loadTools();loadResourcesPrompts();loadStatus();loadConfigView();}catch(e){$('#tglCount').textContent='Toggle failed: '+e.message;cb.checked=!cb.checked;}});
async function addProjectFromInput(){
  const inp=$('#projPath'),msg=$('#projMsg');
  let pathVal=(inp.value||'').trim();
  if(pathVal.length>=2&&((pathVal.startsWith('"')&&pathVal.endsWith('"'))||(pathVal.startsWith("'")&&pathVal.endsWith("'"))))pathVal=pathVal.slice(1,-1).trim();
  if(!pathVal){msg.textContent='Type a project folder path first. Example: C:/Users/you/Downloads/your-project (or ~/your-project)';inp.focus();return;}
  msg.textContent='Adding...';
  try{
    const d=await j('/api/projects/add',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:pathVal})});
    inp.value='';
    const nm=(d.project&&d.project.name)||pathVal;
    msg.textContent='Added: '+nm;
    toast('Project added: '+nm,'ok');
    loadProjects();
  }catch(e){
    const m=(e&&e.message)||'unknown error';
    msg.textContent=m.includes('not a directory')?'Add failed: that folder does not exist. Check the path and try again.':'Add failed: '+m;
  }
}
$('#projAdd').onclick=function(){addProjectFromInput();};
$('#projPath').addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();addProjectFromInput();}});
$('#projTable').addEventListener('click',async(ev)=>{const st=ev.target.closest('button[data-act="proj-settings"]');if(st){openProjectSettings(st.dataset.path);return;}const sw=ev.target.closest('button[data-act="proj-switch"]');if(sw){$('#projMsg').textContent='Switching…';try{await j('/api/projects/switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:sw.dataset.path})});$('#projMsg').textContent='Switched';toast('Project switched','ok');refresh();}catch(e){$('#projMsg').textContent='Switch failed: '+e.message;}return;}const rm=ev.target.closest('button[data-act="proj-remove"]');if(rm){if(rm.disabled)return;if(!await uiConfirm('Remove this project from the registry? This also permanently deletes its .specify planning folder (features, bugfix dossiers, idea assessments) when present. Other project files are not deleted.','Remove project'))return;try{const r=await j('/api/projects/remove',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:rm.dataset.path})});$('#projMsg').textContent=r&&r.specKit&&r.specKit.removed?'Project removed and .specify planning folder deleted':'Project removed from registry';toast(r&&r.specKit&&r.specKit.removed?'Project removed and .specify planning folder deleted':'Project removed from registry','ok');loadProjects();}catch(e){$('#projMsg').textContent='Remove failed: '+e.message;}}});
async function refreshAfterMode(){
  await loadModesContexts();loadStatus();loadToolToggles();loadTools();loadResourcesPrompts();loadConfigView();loadAppSettings();loadStartInfo();loadEcosystem();
}
$('#modeSel').onchange=function(){$('#modeDesc').textContent=(MODE_ACTIVE.length>1?'Active modes: '+MODE_ACTIVE.join(', ')+' — ':'')+modeDescription($('#modeSel').value);};
$('#ctxSel').onchange=function(){$('#ctxDesc').textContent=contextInfoText($('#ctxSel').value,$('#ctxSel').value===CONTEXT_ACTIVE?'active':'selected');};
$('#modeAdd').onclick=async()=>{const name=$('#modeSel').value;try{const d=await j('/api/modes/add',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})});applyModesInfo(d);if($('#modeSel'))$('#modeSel').value=name;$('#modeDesc').textContent='Active modes: '+(d.activeModes||[]).join(', ')+' — '+modeDescription(name);toast('Added mode '+name+' (active: '+((d.activeModes||[]).join(', '))+')','ok');await refreshAfterMode();}catch(e){$('#modeDesc').textContent='Add mode failed: '+e.message;}};
$('#modeUse').onclick=async()=>{const name=$('#modeSel').value;try{const d=await j('/api/mode',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})});applyModesInfo(d);if($('#modeSel'))$('#modeSel').value=name;$('#modeDesc').textContent='Replaced active modes with '+d.active+' — '+modeDescription(d.active);toast('Mode set to '+d.active,'ok');await refreshAfterMode();}catch(e){$('#modeDesc').textContent='Mode failed: '+e.message;}};
$('#modeChips').addEventListener('click',async function(ev){const b=ev.target.closest('button[data-act="mode-remove"]');if(!b)return;try{const d=await j('/api/modes/remove',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:b.dataset.mode})});applyModesInfo(d);toast('Removed mode '+b.dataset.mode+' (active: '+((d.activeModes||[]).join(', '))+')','ok');await refreshAfterMode();}catch(e){$('#modeDesc').textContent='Remove mode failed: '+e.message;}});
$('#ctxUse').onclick=async()=>{const name=$('#ctxSel').value;try{const d=await j('/api/context',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})});CONTEXT_ACTIVE=d.active||name;if(Array.isArray(d.contexts)&&d.contexts.length)CONTEXT_LIST=d.contexts;$('#ctxDesc').textContent=contextInfoText(CONTEXT_ACTIVE,'active');toast('Context set to '+d.active,'ok');loadStatus();loadConfigView();loadModesContexts();loadAppSettings();}catch(e){$('#ctxDesc').textContent='Context failed: '+e.message;}};
$('#ctxExport').onclick=async()=>{const name=$('#ctxSel').value;try{const d=await j('/api/contexts/export',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})});const sub=d.configPath+' ('+d.transport+', '+d.configKind+')'+String.fromCharCode(10)+'CLI: '+d.cli+String.fromCharCode(10)+d.notes;openPreviewModal('Client MCP config - '+d.name,sub,d.text,'Copy config');}catch(e){toast('Export failed: '+e.message,'bad');}};
function openPreviewModal(title,subtitle,bodyText,copyLabel){
  const html='<div class="stats-panel">'
    +'<div class="muted small mono" style="word-break:break-all">'+esc(subtitle||'')+'</div>'
    +'<div class="out-head" style="margin-top:2px"><span class="out-title">Preview</span><button class="btn-xs" type="button" id="previewCopyBtn">'+esc(copyLabel||'Copy')+'</button></div>'
    +'<pre id="previewText" style="max-height:min(62vh,520px);white-space:pre-wrap;overflow:auto">'+esc(bodyText||'')+'</pre>'
    +'</div>';
  openModal(title,html);
  const cb=$('#previewCopyBtn');if(cb)cb.onclick=function(){const pre=$('#previewText');if(pre)copyText(pre.textContent,title+' copied');};
}
$('#resTable').addEventListener('click',async(ev)=>{const b=ev.target.closest('button[data-act="res-read"]');if(!b)return;try{const uri=b.dataset.uri||'';const d=await j('/api/resource/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({uri})});const r=d.result||{};const txt=(r.contents||[]).map(c=>c.text||JSON.stringify(c)).join(String.fromCharCode(10));openPreviewModal('Resource preview',uri,txt||JSON.stringify(d,null,2),'Copy resource');}catch(e){openPreviewModal('Resource preview',b.dataset.uri||'','Read failed: '+e.message,'Copy');}});
$('#resSearch').oninput=function(){RES_STATE.page=1;renderResources();};
$('#prSearch').oninput=function(){renderPrompts();};
$('#prAdapterFilter').onchange=function(){renderPrompts();};
$('#resAdapterFilter').onchange=function(){RES_STATE.page=1;renderResources();};
$('#resShowExternal').onchange=function(){RES_STATE.scope=this.checked?'all':'own';RES_STATE.page=1;$('#resAdapterFilter').value='';loadResourcesPrompts();};
$('#resPager').addEventListener('click',function(ev){const b=ev.target.closest('button[data-act="res-page"]');if(!b||b.disabled)return;const pg=Number(b.dataset.page);if(Number.isFinite(pg)&&pg>=1){RES_STATE.page=pg;renderResources();}});
$('#prTable').addEventListener('click',async(ev)=>{const b=ev.target.closest('button[data-act="pr-get"]');if(!b)return;try{const name=b.dataset.name||'';const d=await j('/api/prompt/get',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,args:{}})});const r=d.result||{};const txt=(r.messages||[]).map(m=>((m.content&&m.content.text)||JSON.stringify(m))).join(String.fromCharCode(10));openPreviewModal('Prompt preview',name,txt||JSON.stringify(d,null,2),'Copy prompt');}catch(e){openPreviewModal('Prompt preview',b.dataset.name||'','Prompt failed: '+e.message,'Copy');}});
function normalizeDomain(v){
  let s=String(v||'').trim().toLowerCase();
  s=s.replace(/^[a-z][a-z0-9+.-]*:\/\//,'');
  s=s.replace(/\/.*$/,'');
  s=s.replace(/^www\./,'');
  return s;
}
function sameArr(a,b){
  const x=Array.isArray(a)?a:[],y=Array.isArray(b)?b:[];
  if(x.length!==y.length)return false;
  for(let i=0;i<x.length;i++){if(String(x[i])!==String(y[i]))return false;}
  return true;
}
function sameObj(a,b){
  const x=a&&typeof a==='object'?a:{},y=b&&typeof b==='object'?b:{};
  const kx=Object.keys(x),ky=Object.keys(y);
  if(kx.length!==ky.length)return false;
  for(const k of kx){if(!Object.prototype.hasOwnProperty.call(y,k)||String(x[k])!==String(y[k]))return false;}
  return true;
}
function makeTagEditor(initial,chipsId,inputId,addId,normalize,emptyText){
  let items=(Array.isArray(initial)?initial.slice():[]).map(function(x){return String(x);}).filter(Boolean);
  const chips=document.getElementById(chipsId);
  const input=document.getElementById(inputId);
  const add=document.getElementById(addId);
  function render(){
    if(!chips)return;
    chips.innerHTML=items.length?items.map(function(v,i){return '<span class="tag-chip">'+esc(v)+'<button type="button" data-tag-remove="'+i+'" title="Remove" aria-label="Remove '+esc(v)+'">×</button></span>';}).join(''):'<span class="muted small">'+esc(emptyText||'None')+'</span>';
  }
  function addValue(){
    if(!input)return;
    const raw=(input.value||'').trim();
    if(!raw)return;
    const val=normalize?normalize(raw):raw;
    if(!val)return;
    if(!items.some(function(x){return x.toLowerCase()===val.toLowerCase();}))items.push(val);
    input.value='';render();input.focus();
  }
  if(add)add.addEventListener('click',addValue);
  if(input)input.addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();addValue();}});
  if(chips)chips.addEventListener('click',function(ev){const b=ev.target.closest('button[data-tag-remove]');if(!b)return;const idx=Number(b.dataset.tagRemove);if(Number.isInteger(idx)){items.splice(idx,1);render();}});
  render();
  return { get:function(){return items.slice();} };
}
async function openAdapterEditor(id,meta,isNew){
  let cfg={};
  try{cfg=(await j('/api/config')).config||{};}catch(e){toast('Could not load config: '+e.message,'bad');return;}
  const adapters=cfg.adapters||{};
  const cur=adapters[id]||{};
  const statusRow=ADAPTERS.find(function(a){return a.id===id;});
  const statusLabel=statusRow?statusRow.status:(isNew?'not configured':'configured');
  const enabledDefault=statusRow?statusRow.status!=='disabled':(isNew?true:cur.enabled!==false);
  const driverList=['','postgres','stdio','http','remote-http','sse'];
  if(cur.driver&&!driverList.includes(cur.driver))driverList.push(cur.driver);
  const aw=cur.allowWrite===true?'true':(cur.allowWrite===false?'false':'');
  const driverOpts=driverList.map(function(d){return '<option value="'+esc(d)+'"'+(String(cur.driver||'')===d?' selected':'')+'>'+(d?esc(d):'Not set (manifest default)')+'</option>';}).join('');
  const badges=(statusRow?badgeFor(statusRow.status):'<span class="badge warn">not configured</span>')
    +(meta&&meta.type?' <span class="badge">'+esc(meta.type)+'</span>':'')
    +(meta&&meta.distribution?' <span class="badge">'+esc(meta.distribution)+'</span>':'')
    +(isNew?' <span class="badge warn">new</span>':'');
  const html='<form id="adapterForm" class="adapter-form" autocomplete="off">'
    +'<div class="adapter-form-head"><div><div class="muted small">Adapter</div><div class="adapter-form-id">'+esc(id)+'</div><div class="row" style="margin-top:5px;gap:5px">'+badges+'</div></div>'
    +'<label class="switch-inline"><input type="checkbox" id="adapterEnabled"'+(enabledDefault?' checked':'')+'> Enabled</label></div>'
    +'<div class="adapter-guide"><div><b>Access &amp; Security</b> controls which hosts this adapter may call (Allowed domains) and which folders it may read or write (Allowed roots, with the project-directory token). <b>Transport &amp; Limits</b> covers URL/command/args and size/time caps. <b>Environment</b> stores names and values locally &mdash; existing values stay redacted as <code>[redacted]</code>.</div></div>'
    +'<div class="adapter-form-grid">'
    +'<div class="form-section"><h3>Access &amp; Security</h3>'
    +'<label class="field-label">Allowed domains</label>'
    +'<div class="tag-editor"><div class="tag-chips" id="adapterDomainsChips"></div><div class="row"><input id="adapterDomainInput" list="adapterDomainSuggest" placeholder="api.example.com" style="flex:1;min-width:170px" autocomplete="off"><button type="button" class="btn-sm" id="adapterDomainAdd">+ Add domain</button></div>'
    +'<datalist id="adapterDomainSuggest"><option value="github.com"></option><option value="api.github.com"></option><option value="raw.githubusercontent.com"></option><option value="generativelanguage.googleapis.com"></option><option value="api.context7.com"></option><option value="localhost"></option></datalist>'
    +'<div class="field-help">Restricts outbound HTTP calls for this adapter. Empty = no domain restriction. Wildcards like *.example.com are supported.</div></div>'
    +'<label class="field-label">Allowed roots</label>'
    +'<div class="tag-editor"><div class="tag-chips" id="adapterRootsChips"></div><div class="row"><input id="adapterRootInput" placeholder="Folder path or PROJECT_DIR token" style="flex:1;min-width:170px" autocomplete="off"><button type="button" class="btn-sm" id="adapterRootAdd">+ Add root</button></div>'
    +'<div class="field-help">Directories this adapter may access. Supports the project directory token from marina.config.json.</div></div>'
    +'<div class="form-grid-3"><div><label class="field-label" for="adapterAllowWrite">Allow write</label><select id="adapterAllowWrite"><option value="">Not set (inherit default)</option><option value="true"'+(aw==='true'?' selected':'')+'>Allowed (true)</option><option value="false"'+(aw==='false'?' selected':'')+'>Blocked (false)</option></select></div>'
    +'<div><label class="field-label" for="adapterDriver">Driver</label><select id="adapterDriver">'+driverOpts+'</select></div>'
    +'<div><label class="field-label" for="adapterTimeoutMs">Timeout (ms)</label><input id="adapterTimeoutMs" type="number" min="0" step="100" placeholder="default" value="'+(cur.timeoutMs!=null?esc(cur.timeoutMs):'')+'"></div></div>'
    +'</div>'
    +'<div class="form-section"><h3>Transport &amp; Limits</h3>'
    +'<label class="field-label" for="adapterUrl">URL</label><input id="adapterUrl" placeholder="https://host/mcp or http://127.0.0.1:PORT" value="'+esc(cur.url||'')+'">'
    +'<div class="form-grid-2" style="margin-top:10px"><div><label class="field-label" for="adapterCommand">Command</label><input id="adapterCommand" placeholder="node / npx / uvx / custom" value="'+esc(cur.command||'')+'"></div>'
    +'<div><label class="field-label" for="adapterCwd">Working directory</label><input id="adapterCwd" placeholder="Project dir or path" value="'+esc(cur.cwd||'')+'"></div></div>'
    +'<div class="form-grid-2" style="margin-top:10px"><div><label class="field-label" for="adapterExe">Executable</label><input id="adapterExe" placeholder="Override binary path" value="'+esc(cur.exe||'')+'"></div>'
    +'<div><label class="field-label" for="adapterMaxRead">Max read bytes</label><input id="adapterMaxRead" type="number" min="0" placeholder="default" value="'+(cur.maxReadBytes!=null?esc(cur.maxReadBytes):'')+'"></div></div>'
    +'<label class="field-label" for="adapterHeaders">Headers <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">(JSON for remote-http, supports $'+'{env:VAR} expansion)</span></label><textarea id="adapterHeaders" spellcheck="false" style="min-height:60px" placeholder="{&quot;Authorization&quot;: &quot;Bearer $'+'{env:LINEAR_API_KEY}&quot;}">'+esc(JSON.stringify(cur.headers&&typeof cur.headers==='object'&&!Array.isArray(cur.headers)?cur.headers:{},null,2))+'</textarea>'
    +'<label class="field-label" for="adapterArgs">Arguments <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">(one per line)</span></label><textarea id="adapterArgs" spellcheck="false" style="min-height:70px" placeholder="-y&#10;@modelcontextprotocol/server-filesystem">'+esc(Array.isArray(cur.args)?cur.args.join('\n'):'')+'</textarea>'
    +'<label class="field-label" for="adapterMaxResponse">Max response bytes</label><input id="adapterMaxResponse" type="number" min="0" placeholder="default" value="'+(cur.maxResponseBytes!=null?esc(cur.maxResponseBytes):'')+'">'
    +'</div></div>'
    +'<div class="form-section"><h3>Environment</h3>'
    +'<label class="field-label">Env var names</label>'
    +'<div class="tag-editor"><div class="tag-chips" id="adapterEnvNamesChips"></div><div class="row"><input id="adapterEnvNameInput" placeholder="GITHUB_PERSONAL_ACCESS_TOKEN" style="flex:1;min-width:170px" autocomplete="off"><button type="button" class="btn-sm" id="adapterEnvNameAdd">+ Add name</button></div><div class="field-help">Names only - values are never displayed.</div></div>'
    +'<label class="field-label">Env values <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">([redacted] keeps the stored secret)</span></label>'
    +'<div class="env-rows" id="adapterEnvRows"></div>'
    +'<button type="button" class="btn-sm" id="adapterEnvAdd">+ Add variable</button>'
    +'</div>'
    +'<div class="form-actions"><span class="inline-msg" id="adapterEditMsg" role="status"></span><button type="button" class="btn-sm" id="adapterCancelBtn">Cancel</button><button type="submit" id="adapterSaveBtn">Save adapter</button></div>'
    +'</form>';
  openModal((isNew?'Add':'Edit')+' Adapter — '+id,html);
  const domainsTag=makeTagEditor(cur.allowedDomains,'adapterDomainsChips','adapterDomainInput','adapterDomainAdd',normalizeDomain,'No domain restriction');
  const rootsTag=makeTagEditor(cur.roots,'adapterRootsChips','adapterRootInput','adapterRootAdd',function(v){return String(v||'').trim();},'No explicit roots');
  const envNamesTag=makeTagEditor(cur.envNames,'adapterEnvNamesChips','adapterEnvNameInput','adapterEnvNameAdd',function(v){return String(v||'').trim();},'No env names');
  let envRows=Object.entries(cur.envVars&&typeof cur.envVars==='object'&&!Array.isArray(cur.envVars)?cur.envVars:{}).map(function(p){return {key:String(p[0]),value:String(p[1])};});
  const envBox=$('#adapterEnvRows');
  function renderEnvRows(){
    if(!envBox)return;
    envBox.innerHTML=envRows.length?envRows.map(function(r,i){return '<div class="env-row"><input data-env-key="'+i+'" placeholder="VARIABLE_NAME" value="'+esc(r.key)+'" spellcheck="false"><input data-env-val="'+i+'" placeholder="value or [redacted]" value="'+esc(r.value)+'" spellcheck="false"><button type="button" class="btn-xs danger" data-env-remove="'+i+'" title="Remove variable">×</button></div>';}).join(''):'<span class="muted small">No environment variables configured.</span>';
  }
  renderEnvRows();
  envBox.addEventListener('input',function(ev){const t=ev.target;if(t.dataset.envKey!=null){const i=Number(t.dataset.envKey);if(envRows[i])envRows[i].key=t.value;}if(t.dataset.envVal!=null){const i=Number(t.dataset.envVal);if(envRows[i])envRows[i].value=t.value;}});
  envBox.addEventListener('click',function(ev){const b=ev.target.closest('button[data-env-remove]');if(!b)return;const i=Number(b.dataset.envRemove);if(Number.isInteger(i)){envRows.splice(i,1);renderEnvRows();}});
  $('#adapterEnvAdd').onclick=function(){envRows.push({key:'',value:''});renderEnvRows();const keys=envBox.querySelectorAll('input[data-env-key]');if(keys.length)keys[keys.length-1].focus();};
  $('#adapterCancelBtn').onclick=closeModal;
  $('#adapterForm').onsubmit=async function(ev){
    ev.preventDefault();
    const btn=$('#adapterSaveBtn'),msg=$('#adapterEditMsg');
    const patch={};
    let parsedHeaders={};const headersRaw=(($('#adapterHeaders')&&$('#adapterHeaders').value)||'').trim();
    if(headersRaw){try{const parsed=JSON.parse(headersRaw);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){msg.textContent='Headers must be a JSON object';return;}parsedHeaders=parsed;}catch(he){msg.textContent='Headers JSON is invalid: '+he.message;return;}}
    const origHeaders=(cur.headers&&typeof cur.headers==='object'&&!Array.isArray(cur.headers))?cur.headers:{};
    if(!sameObj(parsedHeaders,origHeaders))patch.headers=Object.keys(parsedHeaders).length?parsedHeaders:null;
    const domains=domainsTag.get(),origDomains=Array.isArray(cur.allowedDomains)?cur.allowedDomains:[];
    if(!sameArr(domains,origDomains))patch.allowedDomains=domains;
    const roots=rootsTag.get(),origRoots=Array.isArray(cur.roots)?cur.roots:[];
    if(!sameArr(roots,origRoots))patch.roots=roots;
    const envNames=envNamesTag.get(),origEnvNames=Array.isArray(cur.envNames)?cur.envNames:[];
    if(!sameArr(envNames,origEnvNames))patch.envNames=envNames;
    function textPatch(key,val){const orig=cur[key]==null?'':String(cur[key]);const v=String(val==null?'':val);if(v===orig)return;patch[key]=v===''?null:v;}
    textPatch('url',$('#adapterUrl').value);textPatch('command',$('#adapterCommand').value);textPatch('cwd',$('#adapterCwd').value);textPatch('exe',$('#adapterExe').value);textPatch('driver',$('#adapterDriver').value);
    const args=$('#adapterArgs').value.split(/\r?\n/).map(function(s){return s.replace(/^\s+|\s+$/g,'');}).filter(function(s){return s.length>0;});
    const origArgs=Array.isArray(cur.args)?cur.args:[];
    if(!sameArr(args,origArgs))patch.args=args;
    const awSel=$('#adapterAllowWrite').value;
    if(awSel===''){if(cur.allowWrite!==undefined)patch.allowWrite=null;}
    else{const b=awSel==='true';if(cur.allowWrite!==b)patch.allowWrite=b;}
    function numPatch(key,val){
      const raw=String(val==null?'':val).trim();
      const orig=cur[key]==null?null:Number(cur[key]);
      if(raw===''){if(orig!=null)patch[key]=null;return true;}
      const n=Number(raw);
      if(!Number.isFinite(n)||n<0){msg.textContent='Invalid number for '+key;return false;}
      if(orig!==n)patch[key]=n;
      return true;
    }
    if(!numPatch('maxReadBytes',$('#adapterMaxRead').value))return;
    if(!numPatch('maxResponseBytes',$('#adapterMaxResponse').value))return;
    if(!numPatch('timeoutMs',$('#adapterTimeoutMs').value))return;
    const newEnv={};
    for(const r of envRows){
      const k=String(r.key||'').trim();
      if(!k){if(String(r.value||'').trim()){msg.textContent='Env variable name is required';return;}continue;}
      if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)){msg.textContent='Invalid env variable name: '+k;return;}
      newEnv[k]=String(r.value==null?'':r.value);
    }
    const origEnv=cur.envVars&&typeof cur.envVars==='object'&&!Array.isArray(cur.envVars)?cur.envVars:{};
    if(!sameObj(newEnv,origEnv))patch.envVars=newEnv;
    const wantEnabled=!!$('#adapterEnabled').checked;
    const currentlyEnabled=statusRow?statusRow.status!=='disabled':false;
    const needsEnable=wantEnabled!==currentlyEnabled;
    if(!Object.keys(patch).length&&!needsEnable&&statusRow){msg.textContent='No changes to save.';return;}
    btn.disabled=true;msg.textContent='Saving…';
    try{
      if(Object.keys(patch).length){
        await j('/api/adapters/'+encodeURIComponent(id)+'/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({config:patch})});
      }
      if(needsEnable||!statusRow){
        await j('/api/adapters/'+encodeURIComponent(id),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:wantEnabled})});
      }
      toast('Adapter '+(statusRow?'updated':'added')+': '+id,'ok');
      closeModal();refresh();loadConfigView();
    }catch(e){msg.textContent='Save failed: '+e.message;btn.disabled=false;}
  };
}
async function openAddAdapterModal(){
  try{
    const d=await j('/api/adapters/manifests');
    const list=(d.manifests||[]).slice().sort(function(a,b){const ra=a.type==='own'?0:1,rb=b.type==='own'?0:1;if(ra!==rb)return ra-rb;return String(a.id).localeCompare(String(b.id));});
    const own=list.filter(function(m){return m.type==='own';});
    const other=list.filter(function(m){return m.type!=='own';});
    function opt(m){return '<option value="'+esc(m.id)+'">'+esc(m.id)+' — '+esc(m.name||'')+(m.configured?' · configured'+(m.enabled?' (enabled)':' (disabled)'):' · not configured')+'</option>';}
    const opts=(own.length?'<optgroup label="Own adapters — built in ('+own.length+')">'+own.map(opt).join('')+'</optgroup>':'')
      +(other.length?'<optgroup label="Other adapters — external / local ('+other.length+')">'+other.map(opt).join('')+'</optgroup>':'');
    const html='<div class="adapter-guide"><div><b>How adding adapters works:</b> <b>Own adapters</b> are built in and work immediately — pick one below, adjust access/credentials if needed, and Save &amp; apply. <b>Other adapters</b> launch from installed external packages/manifests; selecting one configures its Allowed domains, Allowed roots, transport/launch fields and Environment credentials, then enables it. If an external package is missing, run <code>marina install-adapters</code> first. For a custom MCP server not listed here, add a config-defined <code>adapters.&lt;id&gt;</code> entry with <code>command/args/cwd/envVars</code> to <code>marina.config.json</code> and restart Marina.</div></div>'
      +'<label class="field-label" for="addAdapterSelect">Adapter (own adapters listed first)</label>'
      +'<div class="row"><select id="addAdapterSelect" style="flex:1;min-width:280px">'+(opts||'<option value="">(no manifests)</option>')+'</select><button id="addAdapterGo" type="button">Configure adapter…</button></div>'
      +'<div id="addAdapterMeta" class="muted small" style="margin-top:10px;line-height:1.5"></div>'
      +'<div id="addAdapterMsg" class="inline-msg" style="margin-top:8px"></div>';
    openModal('Add / Configure Adapter',html);
    function updateMeta(){
      const id=$('#addAdapterSelect').value;const m=list.find(function(x){return x.id===id;});
      if(!m){$('#addAdapterMeta').textContent='';return;}
      $('#addAdapterMeta').innerHTML='<b>'+esc(m.id)+'</b> · '+esc(m.type||'')+' · risk '+esc(m.risk||'n/a')+' · '+esc(m.distribution||'')+(m.notes?'<br>'+esc(m.notes):'');
    }
    $('#addAdapterSelect').onchange=updateMeta;updateMeta();
    $('#addAdapterGo').onclick=function(){
      const id=$('#addAdapterSelect').value;
      if(!id){$('#addAdapterMsg').textContent='Select an adapter first';return;}
      const m=list.find(function(x){return x.id===id;});
      openAdapterEditor(id,m,!m||!m.configured);
    };
  }catch(e){openModal('Add / Configure Adapter','<pre>Load failed: '+esc(e.message)+'</pre>');}
}
function openAdapterHelpModal(){
  const html='<div class="adapter-guide"><div><b>Own adapters are always listed first.</b> They are built into Marina (MIT, no install needed) and work immediately.</div></div>'
    +'<div class="format-section" style="display:grid;gap:10px"><div><b>1. Add / enable an installed adapter</b><br>Click <b>+ Add adapter</b>, choose from the dropdown (own adapters first, then external/local manifests), configure Allowed domains, Allowed roots, launch fields or Environment credentials, tick <b>Enabled</b> and press <b>Save &amp; apply</b>. Configured-but-disabled adapters can be enabled from the Adapters table or the same editor.</div>'
    +'<div><b>2. Install an external adapter package</b><br>External manifests launch from optional packages. Run <code>marina install-adapters</code> (flags: <code>--only id,id</code>, <code>--skip id</code>, <code>--include-gpl</code> for GPL-licensed adapters (never bundled), <code>--dry-run</code>). Installed packages live under <code>$MARINA_HOME/adapters</code>.</div>'
    +'<div><b>3. Add a custom MCP server</b><br>For a server that has no manifest, add an entry under <code>adapters</code> in <code>marina.config.json</code>: <code>{"enabled":true,"command":"npx","args":["-y","your-mcp-server"],"cwd":"C:/path/to/project","envVars":{"TOKEN":"..."}}</code>, then restart Marina. It appears in the Adapters table as <code>local-custom</code>.</div>'
    +'<div><b>4. Toggle off what you do not need</b><br>External MCPs are optional; disable unused ones to keep System Health Operational. Own replicas cover git, filesystem, postgres and docker even when the external versions are off.</div></div>'
    +'<div class="form-actions" style="margin-top:12px"><button type="button" class="btn-sm" id="adapterHelpClose">Close</button><button type="button" id="adapterHelpAdd">+ Add adapter</button></div>';
  openModal('How to add adapters in Marina',html);
  $('#adapterHelpClose').onclick=closeModal;
  $('#adapterHelpAdd').onclick=openAddAdapterModal;
}
$('#adapterAddBtn').onclick=openAddAdapterModal;
$('#adapterHelpBtn').onclick=openAdapterHelpModal;
$('#adapters').addEventListener('click', async (ev) => {
  const editBtn = ev.target.closest('button[data-act="adapter-cfg"]');
  if (editBtn) {
    const id = editBtn.dataset.id;
    const meta = ADAPTERS.find(function(a){return a.id===id;})||{};
    openAdapterEditor(id,meta,false);
    return;
  }
  const b = ev.target.closest('button[data-act="adapter"]');
  if (!b) return;
  b.disabled = true;
  try {
    await j('/api/adapters/' + encodeURIComponent(b.dataset.id), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: b.dataset.enable === '1' }) });
    toast('Adapter '+b.dataset.id+' '+(b.dataset.enable==='1'?'enabled':'disabled'),'ok');
  } catch (e) { $('#callOut').textContent = 'Toggle failed: ' + e.message; toast('Adapter toggle failed','bad'); }
  b.disabled = false;
  refresh();
});
$('#savePolicy').onclick=async()=>{
  let pol;try{pol=JSON.parse($('#policyBox').value||'{}');}catch(e){$('#policyMsg').textContent='Invalid JSON: '+e.message;return;}
  try{const d=await j('/api/policy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({policy:pol})});
    $('#policyMsg').textContent=(d.persisted===false?'Saved in memory only (no marina.config.json to write).':'Policy saved.');toast('Policy saved','ok');$('#policyBox').value=JSON.stringify(d.policy,null,2);loadStatus();loadAudit();
  }catch(e){$('#policyMsg').textContent='Save failed: '+e.message;}
};
async function doCall(args){
  const toolNow=TOOLS.find(function(x){return x.name===$('#toolSel').value;});
  const mySeq=++PLAYGROUND_SEQ;
  if($('#confirmBtn'))$('#confirmBtn').classList.add('hidden');
  LAST_CALL=null;
  let autoNote='';
  const missingKey=playgroundMissingPathKey(toolNow,args);
  if(missingKey){
    if(playgroundIsReadTool(toolNow)){
      const ex=exampleValue({type:'string'},missingKey,toolNow)||'README.md';
      args={...args,[missingKey]:ex};
      autoNote='No file path was given, so I used the example "'+ex+'". Edit Arguments to read a different file.';
    }else if(playgroundIsWriteCreateTool(toolNow)){
      const schema=(toolNow&&toolNow.inputSchema)||{};
      const props=schema.properties||{};
      const filled={};
      for(const k of playgroundMissingRequired(toolNow,args))filled[k]=exampleValue(props[k]||{type:'string'},k,toolNow);
      args={...args,...filled};
      autoNote='No path/content was given, so I used example values: path "'+(filled.path||missingKey)+'". Edit Arguments before calling to choose your own file and text.';
    }else if(playgroundIsEditFileTool(toolNow)){
      args={...args,path:'marina-example.txt',oldText:'Hello from Marina',newText:'Hello, I am learning Marina!'};
      autoNote='No file was given, so I used the example scratch file marina-example.txt and its greeting text. Edit Arguments to change a different file or text.';
    }else{
      $('#callOut').textContent='Almost there — '+playgroundPathHint(toolNow,args);
      return;
    }
  }
  if(playgroundIsMoveCopyTool(toolNow)){
    const propsMC=((toolNow&&toolNow.inputSchema)||{}).properties||{};
    const filledMC={};
    const srcVal=args.source!==undefined&&String(args.source||'').trim()?args.source:(args.from!==undefined&&String(args.from||'').trim()?args.from:'');
    const dstVal=args.destination!==undefined&&String(args.destination||'').trim()?args.destination:(args.to!==undefined&&String(args.to||'').trim()?args.to:'');
    if(!String(srcVal||'').trim()){
      if(propsMC.source!==undefined)filledMC.source='marina-example.txt';
      if(propsMC.from!==undefined)filledMC.from='marina-example.txt';
    }
    if(!String(dstVal||'').trim()){
      if(propsMC.destination!==undefined)filledMC.destination='marina-renamed.txt';
      if(propsMC.to!==undefined)filledMC.to='marina-renamed.txt';
    }
    if(Object.keys(filledMC).length){
      args={...args,...filledMC};
      autoNote=(autoNote?autoNote+' ':'')+'No source/destination was given, so I used example values: marina-example.txt -> marina-renamed.txt. Edit Arguments before calling.';
    }
  }
  if(playgroundIsEditFileTool(toolNow)&&!(Array.isArray(args.edits)&&args.edits.length)&&!String(args.oldText||'')){
    $('#callOut').textContent='Almost there — this tool edits a file. Type {"path":"marina-example.txt","oldText":"text to find","newText":"replacement"} in Arguments (or click Example args, then edit the values).';
    return;
  }
  let missingOther=playgroundMissingRequired(toolNow,args).filter(function(k){return k!==missingKey;});
  if(missingOther.length&&(playgroundIsReadTool(toolNow)||playgroundIsWriteCreateTool(toolNow))){
    const schema2=(toolNow&&toolNow.inputSchema)||{};
    const props2=schema2.properties||{};
    const filled2={};
    for(const k of missingOther)filled2[k]=exampleValue(props2[k]||{type:'string'},k,toolNow);
    args={...args,...filled2};
    const fillNote='I also filled example values for: '+missingOther.join(', ')+'.';
    autoNote=autoNote?(autoNote+' '+fillNote):fillNote;
    missingOther=playgroundMissingRequired(toolNow,args);
  }
  if(playgroundIsReadTool(toolNow)){
    const propsQ=((toolNow&&toolNow.inputSchema)||{}).properties||{};
    const qName=String((toolNow&&toolNow.name)||'').toLowerCase();
    const qAuto=/(search|find|query)/.test(qName)&&!/(list|stats|export|empty_files|large_files|similar_files|dead_code|not_matching)/.test(qName);
    const qKeys=qAuto?['query','pattern','search','keyword','term'].filter(function(k){return propsQ[k]!==undefined&&(args[k]==null||String(args[k]).trim()==='');}):[];
    if(qKeys.length){
      const chosen=qKeys.includes('query')?'query':qKeys[0];
      const filledQ={};
      filledQ[chosen]=exampleValue(propsQ[chosen]||{type:'string'},chosen,toolNow);
      args={...args,...filledQ};
      const fillNote2='I also filled example values for: '+chosen+'.';
      autoNote=autoNote?(autoNote+' '+fillNote2):fillNote2;
    }
  }
  if(playgroundIsReadTool(toolNow)||playgroundIsDirTool(toolNow)){
    const beforeExtra=JSON.stringify(args||{});
    const extraArgs=playgroundExtraExampleArgs(toolNow,args||{});
    if(JSON.stringify(extraArgs)!==beforeExtra){
      const addedKeys=Object.keys(extraArgs).filter(function(k){return args[k]==null||String(args[k]).trim()==='';});
      args=extraArgs;
      if(addedKeys.length){
        const fillNote3='I also filled example values for: '+addedKeys.join(', ')+'.';
        autoNote=autoNote?(autoNote+' '+fillNote3):fillNote3;
      }
    }
  }
  if(missingOther.length){
    $('#callOut').textContent='Almost there — this tool needs: '+missingOther.join(', ')+'. Click “Example args” to fill safe examples, or type the values in Arguments.';
    return;
  }
  const customGuide=playgroundMissingCustom(toolNow,args);
  if(customGuide){$('#callOut').textContent=customGuide;return;}
  const preGuide=playgroundPreflightGuidance(toolNow,args);
  if(preGuide){$('#callOut').textContent=preGuide;return;}
  const samePair=playgroundSamePathPair(args);
  if(samePair){
    $('#callOut').textContent='Almost there — source and destination are the same path ('+samePair+'). Use different names, e.g. {"source":"marina-example.txt","destination":"marina-renamed.txt"}.';
    return;
  }
  $('#callBtn').disabled=true;$('#callOut').textContent='Calling…';$('#confirmBtn').classList.add('hidden');LAST_CALL=null;
  try{let d=await j('/api/call',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tool:toolNow?toolNow.name:$('#toolSel').value,args})});
    if(mySeq!==PLAYGROUND_SEQ)return;
    let text=(d.result&&Array.isArray(d.result.content))?d.result.content.map(c=>c.text||JSON.stringify(c)).join(String.fromCharCode(10)):JSON.stringify(d.result,null,2);
    const needsConfirm=!!(d.result&&d.result.isError&&text.includes('Confirmation required'));
    const scratchWrite=playgroundIsWriteCreateTool(toolNow)&&String(args.path||'').replace(/\\/g,'/').endsWith('marina-example.txt');
    if(needsConfirm&&scratchWrite){
      const d2=await j('/api/call',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tool:toolNow.name,args:{...args,__confirm:true}})});
      if(mySeq!==PLAYGROUND_SEQ)return;
      d=d2;
      text=(d.result&&Array.isArray(d.result.content))?d.result.content.map(c=>c.text||JSON.stringify(c)).join(String.fromCharCode(10)):JSON.stringify(d.result,null,2);
      const retryNote='Permission confirmed automatically for this example scratch file.';
      autoNote=autoNote?(autoNote+' '+retryNote):retryNote;
    }
    const stillNeedsConfirm=!!(d.result&&d.result.isError&&text.includes('Confirmation required'));
    const confirmGuide=stillNeedsConfirm?'This needs your permission (Marina safety check). Click “Confirm & retry” below to allow it.\n':'';
    const friendly=(d.result&&d.result.isError&&!stillNeedsConfirm)?playgroundFriendlyError(toolNow,text,args):'';
    const shown=stillNeedsConfirm?confirmGuide.trim():((d.result&&d.result.isError&&!friendly?'[error] ':'')+(friendly||text));
    $('#callOut').textContent=(autoNote?autoNote+'\n':'')+shown;
    if(stillNeedsConfirm){LAST_CALL={args};const cb=$('#confirmBtn');cb.classList.remove('hidden');if(cb.focus)cb.focus();}
  }catch(e){if(mySeq===PLAYGROUND_SEQ)$('#callOut').textContent='Call failed: '+e.message;}
  if(mySeq===PLAYGROUND_SEQ){
    $('#callBtn').disabled=false;loadAudit();loadStatus();loadToolUsage();loadExecutions();
  }
}
$('#callBtn').onclick=()=>{let args={};try{args=JSON.parse($('#argsBox').value||'{}');}catch(e){$('#callOut').textContent='Invalid JSON args: '+e.message;return;}doCall(args);};
$('#confirmBtn').onclick=()=>{if(!LAST_CALL)return;const args=Object.assign({},LAST_CALL.args,{__confirm:true});$('#argsBox').value=JSON.stringify(args,null,2);doCall(args);};
$('#argsBox').addEventListener('keydown',function(ev){if((ev.ctrlKey||ev.metaKey)&&ev.key==='Enter'){ev.preventDefault();$('#callBtn').click();}});

const MODE_PLAIN={interactive:"asks before risky actions",editing:"can change files without asking",planning:"read-only (deny-list) - looks but does not change","one-shot":"read-only single task (deny-list based)",benchmark:"read-only with timing (deny-list based)","query-projects":"read-only exploration (allowlist)",onboarding:"all tools with action confirmations","no-onboarding":"confirmations on risky actions","no-memories":"memory disabled"};
const START_WORKFLOWS=[
  {id:"understand",title:"Understand a project",what:"Make the agent map the folder and explain how the pieces fit before changing anything.",prompt:"Index this project with Marina, then explain the main folders, entry points and how data flows. Do not edit files.",tools:["semantic_index_project","semantic_search","code_tools_get_symbols_overview"]},
  {id:"bug",title:"Find a bug or risky code",what:"Ask the agent to scan for common problems and explain findings in plain English before fixing.",prompt:"Scan this project for likely bugs and security risks with Marina. Explain each finding in simple terms and suggest the smallest safe fix.",tools:["bug_hunter_scan","code_tools_run_inspections","lsp_diagnostics"]},
  {id:"refactor",title:"Rename or move code safely",what:"Language-server refactors preview every edit first. Nothing changes until you confirm apply.",prompt:"Find the symbol I mean with Marina and show me a preview before renaming or moving it. Do not apply edits until I confirm.",tools:["lsp_find_symbol","lsp_rename","lsp_safe_delete"]},
  {id:"errors",title:"Understand errors in a file",what:"Diagnostics show mistakes like typos or wrong types, and where they are.",prompt:"Check this file with Marina diagnostics and explain the errors in beginner-friendly language with suggested fixes.",tools:["lsp_diagnostics","lsp_definition","lsp_hover"]},
  {id:"tests",title:"Run tests and quality checks",what:"Let the agent run the project test or analysis commands and summarize what passed or failed.",prompt:"Run the available tests and quality checks with Marina and summarize failures with concrete next steps.",tools:["dev_tools_run_npm_test","flutter_test","code_tools_run_inspections"]},
  {id:"review",title:"Review changes before committing",what:"See what changed, catch mistakes, and save important decisions as notes.",prompt:"Review my uncommitted changes with Marina. Explain what changed, flag risks, and do not commit.",tools:["git_own_status","git_own_diff","memory_save"]},
  {id:"plan",title:"Plan a bigger task",what:"Break a complex request into steps the agent can follow without getting lost.",prompt:"Create a short step-by-step plan for this task with Marina and list which files will be touched before making changes.",tools:["workflow_plan_create","semantic_context","memory_list"]}
];
const GLOSSARY=[
  {term:"Agent",plain:"An AI helper that can read files, write code and use tools when you ask it to.",example:"OpenCode, Claude, Codex or another AI assistant."},
  {term:"MCP (Model Context Protocol)",plain:"A standard way for AI apps to use tools and data. Marina speaks MCP so many agents can connect to it."},
  {term:"Tool",plain:"One action an agent can perform, like 'read a file', 'search the project' or 'run tests'."},
  {term:"Tool call",plain:"When the agent actually uses a tool. Marina checks the safety rules and records what happened."},
  {term:"Adapter",plain:"A bundle that adds a group of related tools, for example files, git, language servers or GitHub."},
  {term:"LSP / Language Server",plain:"A helper for a programming language. It spots errors, explains code and can rename symbols safely."},
  {term:"Diagnostics",plain:"Error and warning messages from a language server about your code."},
  {term:"Symbol",plain:"A named thing in code: a function, class, variable or method."},
  {term:"Refactor",plain:"Changing code structure without changing what it does, for example renaming a function."},
  {term:"Preview / Apply",plain:"Preview shows what would change. Apply actually writes the change after you confirm."},
  {term:"Mode",plain:"A safety setting. interactive asks before risky actions, planning is read-only (deny-list based), editing lets the agent change files."},
  {term:"Context",plain:"Tells Marina which agent app you are using, so exports and defaults fit that app."},
  {term:"Policy",plain:"Rules deciding what an agent may do: allow, ask first, block, or limit output and time."},
  {term:"Confirmation",plain:"A safety prompt asking you to approve a risky action before it runs."},
  {term:"Project / Workspace",plain:"The folder your agent is allowed to work in. Change it in Projects & modes."},
  {term:"Memory",plain:"Short notes saved locally that agents can read in future chats: decisions, commands and preferences."},
  {term:"Prompt",plain:"Instructions you give an agent. The coding tasks on this page include copyable prompts."},
  {term:"Resource",plain:"Read-only information an agent can open, like a document or report."},
  {term:"Audit log",plain:"A local history of tool calls with secrets hidden, so you can review what happened."},
  {term:"Token",plain:"A small piece of text produced by an AI model. Marina also counts input and output size in Advanced Stats."},
  {term:"Playground",plain:"A form where you can try a tool yourself with example inputs before letting an agent use it."},
  {term:"Managed install",plain:"Marina downloads a tool or language server into its own folder, with no admin rights needed, only when you click Install."},
  {term:"Release asset",plain:"A ready-made file published by a project, like a ZIP or .exe, that Marina can download for you."},
  {term:"Environment variable / Secret",plain:"A private setting such as an API key or password. Values stay masked in Marina."},
  {term:"Read-only",plain:"Can look at files and data but cannot change anything."}
];
const NEWBIE_SECTION_GUIDES={
  "sec-overview":{title:"What am I looking at?",what:"This is Marina's health dashboard. It shows whether the app is running, how many tools are available and which project is active. You do not need to change anything here to use your agent.",steps:["Green or blue badges mean things are working.","Current Configuration shows the active project, language helpers, active modes and agent context.","If something looks wrong, open System Health or ask an agent: Check Marina health and explain the problem."],terms:["Adapter","Tool","Policy","Context"]},
  "sec-memory":{title:"What is Memory for?",what:"Memory is a notepad of facts your agents should remember between chats, like how to run tests or important project rules.",steps:["Add short notes such as: Tests run with npm test.","Leave Project blank for rules that suit all projects, or type a project name (for example delivery_app) so agents load that note only in that project.","Agents with memory tools can read these notes later.","Delete a note any time; nothing else is affected."],terms:["Memory","Resource"]},
  "sec-workspace":{title:"Projects, modes and contexts?",what:"Projects are folders agents may work in. Modes decide how much an agent may do without asking. Context tells Marina which agent app you use.",steps:["Beginners: use interactive mode so risky actions ask first; planning is read-only (deny-list based).","Switch project only to the folder you want the agent to work on.","Changing modes never deletes files."],terms:["Project / Workspace","Mode","Context","Policy"]},
  "sec-adapters":{title:"What are adapters?",what:"Adapters are connectors that give Marina groups of tools. Built-in adapters work on this computer; external ones are optional add-ons.",steps:["Keep built-in adapters enabled for normal coding tasks.","You can turn an adapter off without uninstalling anything.","If you do not recognise an external adapter, leave it off."],terms:["Adapter","Tool"]},
  "sec-lsp":{title:"What are language servers?",what:"Language servers are optional coding helpers per language. They find errors, explain code and power safe renames. Marina has 79 recipes and can install many automatically.",steps:["Click the i icon on any row for plain help, commands and settings.","Install buttons download into Marina's own folder; no admin rights needed.","Manual rows have a Run button for your detected operating system.","Refactors preview first and only change files when apply is true."],terms:["LSP / Language Server","Diagnostics","Symbol","Refactor","Preview / Apply"]},
  "sec-tools":{title:"How do I try a tool safely?",what:"Tools are individual actions an agent can take. The Playground lets you test one yourself with example inputs.",steps:["Pick a tool from the list, then click Example args to see a starter input.","Click Call tool to run it. In interactive mode risky tools ask for confirmation.","Use the toggle list below to turn tools on or off."],terms:["Tool","Tool call","Playground","Confirmation"]},
  "sec-resources":{title:"What are resources and prompts?",what:"Resources are read-only documents or data an agent can open. Prompts are reusable instructions written by Marina adapters.",steps:["Click Read or Get to preview what an agent would receive.","External resources stay hidden unless you tick Show external.","Nothing here changes your project."],terms:["Resource","Prompt","Read-only"]},
  "sec-ecosystem":{title:"What is the Ecosystem page?",what:"This page shows the adapter catalog, installed skill and prompt packs, and the publisher keys you trust. Catalog, pack, trust and remote operations can be done here or with the Marina CLI.",steps:["Built-in Marina own adapters are signed with the Marina Team release key and show trusted (own); the built-in key is listed under trusted keys and cannot be removed. Verified third-party manifests show unsigned unless their publisher signs them.","Search or filter the catalog by signature or tier, and click Details to inspect a manifest.","Click Verify on an installed pack to check its stored manifest and files for drift.","Remote browsing and Sync remote are opt-in: set catalog.allowRemote=true and catalog.remoteUrl / catalog.packRemoteUrl in marina.config.json (or MARINA_ALLOW_REMOTE_CATALOG=1 / MARINA_ALLOW_REMOTE_PACKS=1) first."],terms:["Catalog","Pack","Signature","Trusted key"]},
  "sec-spec-kit":{title:"What is Spec Kit? (simple guide)",what:"Spec Kit is a simple planner. You describe what you want, it writes short planning files, then gives you a to-do list. Think: Describe -> Plan -> Build step by step. You do not need to know tool names — use the buttons.",steps:["New here? Click Set up Spec Kit (or Start something new below — it sets up automatically).","Type a short title like 'Add invoice reminder emails', choose New feature, and click Create.","In your feature row use Write plan, then Make task list, then Check quality.","Work through Your to-do list: Start, then Done when finished. Stuck means blocked.","Use Read to see the plain written description, Work on this to switch features, and Delete to remove one."],terms:["Spec","Plan","Tasks","Constitution"]},
  "sec-usage":{title:"What am I seeing here?",what:"This page shows how often agents use tools and which tool ran most recently. It helps you understand what your agent is doing.",steps:["Usage counts come from the local audit trail on this computer.","Errors are failed tool runs; normal confirmation prompts are not errors.","Open Audit log for individual call details."],terms:["Tool call","Audit log"]},
  "sec-policy":{title:"Do I need to edit Policy?",what:"Policy is an advanced rulebook for what agents may run, when they must ask first, and how much output or time is allowed. Safe defaults are already set.",steps:["For everyday use, change modes in Projects & modes instead of editing JSON.","If you edit JSON, click Save policy; invalid JSON is rejected.","Ask an agent to explain any existing rule before changing it."],terms:["Policy","Confirmation"]},
  "sec-secrets":{title:"Are secrets safe here?",what:"Secrets are private values like API keys or passwords for external services. Marina loads them for adapters but masks them in tables, exports and logs.",steps:["You can use Marina without any secrets if you only use built-in adapters.","Environment requirements lists what enabled adapters need and whether it is set.","Use Set value to store a value locally; never paste secrets into prompts or chat."],terms:["Environment variable / Secret","Adapter"]},
  "sec-audit":{title:"What is the audit log?",what:"The audit log is a local history of recent tool calls, including which adapter was used and whether it succeeded. Private values are redacted.",steps:["Filter by status or search text to find an action.","Export downloads the log for your own review.","This is evidence of what happened; reading it never changes anything."],terms:["Audit log","Tool call"]}
};
function renderStartWorkflows(){
  const el=$("#startWorkflows");if(!el)return;
  el.innerHTML=START_WORKFLOWS.map(function(w,i){
    const tools=w.tools.map(function(t){return '<button type="button" class="btn-xs mono start-tool-btn" data-start-tool="'+esc(t)+'" title="Open this tool in the Playground">'+esc(t)+'</button>';}).join(" ");
    return '<article class="workflow-card"><div class="eyebrow">Task '+(i+1)+'</div><h3>'+esc(w.title)+'</h3><div class="card-sub">'+esc(w.what)+'</div><div class="workflow-prompt-label"><span>Prompt for your agent</span><button type="button" class="btn-xs" data-copy-text="'+esc(w.prompt)+'">Copy prompt</button></div><div class="workflow-prompt mono">'+esc(w.prompt)+'</div><div class="workflow-tools"><span class="muted small">Tools to try:</span> '+tools+'</div></article>';
  }).join("");
}
function renderGlossary(){
  const q=($("#glossarySearch")&&$("#glossarySearch").value||"").trim().toLowerCase();
  const list=GLOSSARY.filter(function(g){return !q||g.term.toLowerCase().indexOf(q)>=0||g.plain.toLowerCase().indexOf(q)>=0||(g.example||"").toLowerCase().indexOf(q)>=0;});
  const el=$("#glossaryList");if(!el)return;
  el.innerHTML=list.map(function(g){return '<div class="glossary-item"><b>'+esc(g.term)+'</b><div>'+esc(g.plain)+'</div>'+(g.example?'<div class="muted small">Example: '+esc(g.example)+'</div>':'')+'</div>';}).join("")||'<div class="muted small">No matching words. Try another search.</div>';
}
function renderStartSection(){renderStartWorkflows();renderGlossary();}
async function loadStartInfo(){
  try{
    const [st,lsp,tr]=await Promise.all([j("/api/status"),j("/api/lsp/status"),j("/api/tools/all")]);
    const proj=st.projectDir||"";
    const parts=proj.split(String.fromCharCode(92)).join("/").split("/").filter(Boolean);
    if($("#startProject"))$("#startProject").textContent=parts.length?parts[parts.length-1]:"No project selected";
    if($("#startProjectPath"))$("#startProjectPath").textContent=proj||"";
    const tools=tr.tools||[];
    if($("#startTools"))$("#startTools").textContent=tools.length+" tools configured";
    const lspServers=lsp.servers||[];const avail=(lsp.available||[]).length;
    const osLabel=({windows:"Windows",macos:"macOS",linux:"Linux"})[lsp.currentOs]||lsp.currentOs||"";
    if($("#startLsp"))$("#startLsp").textContent=avail+" of "+lspServers.length+" available"+(osLabel?" - "+osLabel:"");
    const modes=(Array.isArray(st.activeModes)&&st.activeModes.length)?st.activeModes:(st.mode?[st.mode]:[]);
    if($("#startModes"))$("#startModes").textContent=modes.join(" + ")||"interactive";
    if($("#startModesPlain"))$("#startModesPlain").textContent=modes.map(function(m){return m+": "+(MODE_PLAIN[m]||"controls what the agent may do");}).join(" - ");
    if($("#startContext"))$("#startContext").textContent=st.context||"general agent";
  }catch(e){if($("#startProject"))$("#startProject").textContent="Summary unavailable: "+e.message;}
}
function openStartTool(name){
  if(typeof TOOLS!=="undefined"&&Array.isArray(TOOLS)&&TOOLS.some(function(t){return t.name===name;})){selectTool(name);return;}
  if($("#toolFilter"))$("#toolFilter").value=name;
  if(typeof renderTools==="function")renderTools();
  goSection("sec-tools");
  toast("Tool "+name+" is not enabled yet. Enable its adapter in Adapters or pick another tool.","warn");
}
function openAgentConnectModal(){
  const lines=[
    "Marina lets AI coding agents use tools on this computer safely.",
    "",
    "1. Connect your agent (one time)",
    "   OpenCode: keep this entry in opencode.json under mcp.servers:",
    '     "marina": { "type": "local", "command": ["node", "<path-to-marina>/bin/marina.js", "mcp"] }',
    "   Claude Desktop or other MCP clients: run marina export claude (writes claude_desktop_config.json) or marina export generic (prints a copyable config).",
    "   HTTP-capable agents: run marina mcp --http --port 4312 --token <secret> and use that URL and token.",
    "",
    "2. Give your agent a simple first task:",
    "   Use Marina tools to index this project with semantic_index_project and explain the main folders and entry points. Do not edit files.",
    "",
    "3. Nothing happens silently: risky actions ask for confirmation in interactive mode, and planning mode is read-only (deny-list based).",
    "",
    "Useful commands (run in a terminal inside your project):",
    "  marina start                 start dashboard + adapters",
    "  marina mcp                   MCP over stdio for desktop agents",
    "  marina export opencode       merge OpenCode config into opencode.json",
    "  marina export claude         write Claude Desktop config file",
    "  marina list-tools            see all tools your agent can use",
    "",
    "Tip: OpenCode is already configured for the active project. For other apps, use the export command above."
  ];
  openPreviewModal("Connect an agent to Marina","Plain-language setup",lines.join(String.fromCharCode(10)),"Copy setup notes");
}
function openGlossaryTerm(term){
  const key=String(term||"").toLowerCase();
  const g=GLOSSARY.find(function(x){return x.term.toLowerCase()===key||x.term.toLowerCase().indexOf(key)>=0;});
  if(!g){goSection("sec-start");return;}
  const nl=String.fromCharCode(10);
  openPreviewModal('What does "'+g.term+'" mean?',"Plain-language glossary",g.term+nl+g.plain+(g.example?nl+nl+"Example: "+g.example:""),"Copy explanation");
}
function injectSectionHelp(){
  Object.keys(NEWBIE_SECTION_GUIDES).forEach(function(id){
    const sec=document.getElementById(id);if(!sec||sec.querySelector(".newbie-help"))return;
    const head=sec.querySelector(".page-head");if(!head)return;
    const info=NEWBIE_SECTION_GUIDES[id];
    const details=document.createElement("details");details.className="card newbie-help";
    details.innerHTML='<summary>New to this? '+esc(info.title)+'</summary><div class="newbie-help-body"><p>'+esc(info.what)+'</p>'+(info.steps&&info.steps.length?'<ul>'+info.steps.map(function(st){return '<li>'+esc(st)+'</li>';}).join("")+'</ul>':"")+(info.terms&&info.terms.length?'<div class="muted small">Words explained: '+info.terms.map(function(t){return '<button type="button" class="btn-xs" data-glossary="'+esc(t)+'">'+esc(t)+'</button>';}).join(" ")+'</div>':"")+'</div>';
    if(id==='sec-overview'){const badge=document.getElementById('runtimeBadge');const sum=details.querySelector('summary');if(badge&&sum){badge.style.float='right';badge.style.marginLeft='12px';sum.appendChild(badge);}}
    head.insertAdjacentElement("afterend",details);
  });
}
$("#glossarySearch").oninput=renderGlossary;
$("#helpBtn").onclick=function(){goSection("sec-start");};
$("#startRefresh").onclick=function(){loadStartInfo();toast("Summary refreshed","ok");};
document.addEventListener("click",function(ev){
  const g=ev.target.closest("[data-goto]");if(g){goSection(g.dataset.goto);return;}
  const c=ev.target.closest("[data-copy-text]");if(c){copyText(c.dataset.copyText,"Copied to clipboard");return;}
  const a=ev.target.closest("[data-start-action]");if(a){if(a.dataset.startAction==="connect")openAgentConnectModal();return;}
  const t=ev.target.closest("[data-start-tool]");if(t){openStartTool(t.dataset.startTool);return;}
  const gl=ev.target.closest("[data-glossary]");if(gl){openGlossaryTerm(gl.dataset.glossary);return;}
});
renderStartSection();
injectSectionHelp();
loadStartInfo();

/* ---------- Scrollspy ---------- */
try{
  if('IntersectionObserver' in window){
    const obs=new IntersectionObserver(function(entries){
      entries.forEach(function(en){if(en.isIntersecting&&NAV_HIGHLIGHT_MODE!=='click'&&Date.now()>navScrollLockUntil)setActiveNav(en.target.id);});
    },{rootMargin:'-18% 0px -68% 0px',threshold:0});
    document.querySelectorAll('.section[id]').forEach(function(s){obs.observe(s);});
  }
}catch(e){}

window.addEventListener('scrollend',function(){navScrollLockUntil=0;if(NAV_HIGHLIGHT_MODE==='click'&&document.getElementById(navOpenSectionId))setActiveNav(navOpenSectionId);});
(function(){const h=(location.hash||'').replace(/^#/,'');if(h&&document.getElementById(h)){navOpenSectionId=h;setActiveNav(h);if(h==='sec-advanced-stats')loadAdvancedStatsSection();}})();
applyNavSectionVisibility();
refresh();
window.addEventListener('focus',function(){if(SERVER_STOPPED)return;refreshUsage();loadProjects();loadStatus();loadConfigView();loadAppSettings();loadAppCommands();});
document.addEventListener('visibilitychange',function(){if(!document.hidden&&!SERVER_STOPPED){refreshUsage();loadProjects();loadStatus();loadConfigView();loadAppSettings();loadAppCommands();}});
window.addEventListener('focus',function(){if(SERVER_STOPPED)return;loadSpecKit();});
document.addEventListener('visibilitychange',function(){if(!document.hidden&&!SERVER_STOPPED)loadSpecKit();});
USAGE_TIMER=setInterval(refreshUsage,5000);
</script>
</body>
</html>`;

module.exports = { PAGE };
