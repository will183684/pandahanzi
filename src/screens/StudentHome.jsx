import { useState, useEffect } from "react";
import { C, ACTIVITIES, LEVEL_BY_NO } from "../theme";
import Panda from "../components/Panda";
import { Confetti, BigButton } from "../components/ui";
import { speak, stopAudio } from "../audio";
import { blockLabel as quizLabel } from "../quiz";

/* ===================================================================
   Student Home
   =================================================================== */
export default function StudentHome({
  studentName, meta, progress, readOnly, avatar, onChangeAvatar,
  onOpenActivity, onOpenArchive, onOpenAssessment, onLogout,
  quizBlocks, quizResults, onOpenQuiz, weakCount, onOpenFixup,
}) {
  const doneCount = ACTIVITIES.filter((_, i) => progress[i]).length;
  const allDone = doneCount === ACTIVITIES.length;
  const [showFinale, setShowFinale] = useState(false);

  /* 「本周全部完成」这一屏是全屏遮罩，一课只该庆祝一次。

     以前的写法是「只要全做完了就弹」，而每次从活动返回首页都是一次重新
     挂载 —— 于是第二遍练习时，每做完一个活动回到首页就被它盖住一次。
     孩子照着卡片点，点的全是遮罩，看起来就是「练习卡住了、点了没反应」。

     用 localStorage 记住这一课庆祝过了。换一课（meta.id 变）自然会再庆祝。 */
  const finaleKey = `panda_finale:${studentName}:${meta && meta.id}`;
  useEffect(() => {
    if (!allDone || readOnly || !meta || !meta.id) return;
    let seen = false;
    try { seen = localStorage.getItem(finaleKey) === "1"; } catch (e) { /* 隐私模式下读不到就当没庆祝过 */ }
    if (seen) return;
    try { localStorage.setItem(finaleKey, "1"); } catch (e) { /* ignore */ }
    setShowFinale(true);
  }, [allDone, readOnly, meta, finaleKey]);

  /* 本周全部做完时也念一句 */
  useEffect(() => {
    if (!showFinale) return undefined;
    speak("本周全部完成，你真棒", { rate: 0.8 });
    return stopAudio;
  }, [showFinale]);

  /* 「全部完成」这句只能在真的全做完时说。
     以前是 messages[Math.min(doneCount, 4)]，而活动有 6 个、鼓励语只有 5 条 ——
     做完 4 项就已经在喊「全部完成，太厉害啦！」，家长照着这句话退出来，
     发现少了两颗星，还以为是星星丢了。 */
  const progressMsgs = ["继续加油，PanPan陪着你！", "你做得真好！", "再来一个就更厉害啦！", "了不起，快完成啦！"];
  const message = allDone
    ? "全部完成，太厉害啦！"
    : progressMsgs[Math.min(doneCount, progressMsgs.length - 1)];
  const lv = meta.level ? LEVEL_BY_NO[meta.level] : null;

  return (
    <div style={{ position: "relative" }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 6 }}>
        <button
          onClick={onChangeAvatar}
          title="换一个头像"
          style={{
            border: "none", background: "none", padding: 0, cursor: "pointer", lineHeight: 0,
            animation: "pa-jump 1.4s ease-in-out infinite",
          }}
        >
          <Panda sz={120} avatar={avatar} />
        </button>
        <button
          onClick={onChangeAvatar}
          style={{
            border: "none", background: "none", padding: "2px 6px", cursor: "pointer",
            fontSize: 13, color: "#9C9382", textDecoration: "underline",
          }}
        >换个小动物 🔄</button>
        <h1 style={{ margin: "6px 0 0", fontSize: 26 }}>你好，{studentName}！👋</h1>
        <span style={{
          display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center",
          background: "#EAF6EC", color: C.bamboo, fontWeight: 700,
          borderRadius: 999, padding: "6px 14px", fontSize: 15, border: `1px solid ${C.bamboo}33`,
        }}>
          {lv && (
            <span style={{
              background: lv.color, color: "#fff", fontSize: 12, fontWeight: 800,
              borderRadius: 6, padding: "2px 7px",
            }}>{lv.name} {lv.sub}</span>
          )}
          <span>{meta.label} · {meta.chars.join("")}</span>
        </span>
      </div>

      <div style={{
        display: "grid", gridTemplateColumns: "1fr", gap: 12, marginTop: 22,
      }} className="pa-tile-grid">
        {ACTIVITIES.map((a, i) => (
          <button
            key={a.key}
            onClick={() => onOpenActivity(i)}
            style={{
              textAlign: "left", display: "flex", alignItems: "center", gap: 14, padding: 16,
              borderRadius: 18, border: `2px solid ${progress[i] ? C.gold : C.border}`,
              background: progress[i] ? "#FFFBF2" : C.card, cursor: "pointer", minHeight: 56,
            }}
          >
            <span style={{ fontSize: 38 }}>{a.emoji}</span>
            <span style={{ flex: 1 }}>
              <span style={{ display: "block", fontSize: 19, fontWeight: 800 }}>{a.name}</span>
              <span style={{
                display: "block", fontSize: 14,
                color: progress[i] ? C.bamboo : "#8A8276",
                fontWeight: progress[i] ? 700 : 400,
              }}>
                {progress[i] ? "✅ 已完成 · 点一下再做一遍" : a.desc}
              </span>
            </span>
            {/* 每一项都给一颗星：做完是金的，没做是空的。
                原来没做完就什么都不显示，家长看不出「这一项还没做」和
                「这一项根本没有星星」的区别，只觉得星星丢了。 */}
            <span style={{ fontSize: 26, color: progress[i] ? undefined : "#C4BCAD" }}>
              {progress[i] ? "⭐" : "☆"}
            </span>
          </button>
        ))}
      </div>

      {/* 单元小测：每五课一张卷子，学完第 5、10、15… 课才出现。
          放在六个活动下面 —— 它不是每天练的，是学完一段回头查一查。 */}
      {onOpenQuiz && (quizBlocks || []).length > 0 && (
        <div style={{ marginTop: 18 }}>
          <p style={{ fontSize: 14, color: "#9C9382", margin: "0 0 8px", textAlign: "center" }}>
            学完五课，来测一测读得懂不懂 📝
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
            {quizBlocks.map((b) => {
              const last = (quizResults || {})[String(b)];
              return (
                <button
                  key={b}
                  onClick={() => onOpenQuiz(b)}
                  style={{
                    minHeight: 56, padding: "8px 16px", borderRadius: 16, cursor: "pointer",
                    border: `2px solid ${C.gold}`, background: "#FFFBF2", textAlign: "left",
                  }}
                >
                  <span style={{ display: "block", fontWeight: 800, fontSize: 16 }}>
                    📝 小测 · {quizLabel(b)}
                  </span>
                  <span style={{ display: "block", fontSize: 12, color: "#9C9382" }}>
                    {last ? `上次 ${last.correct}/${last.total} 题` : "15 道题 · 还没做过"}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 错题订正：只有真错过东西才出现，没错过不该凭空多一个按钮 */}
          {onOpenFixup && weakCount > 0 && (
            <div style={{ marginTop: 12, display: "flex", justifyContent: "center" }}>
              <button
                onClick={onOpenFixup}
                style={{
                  minHeight: 56, padding: "8px 18px", borderRadius: 16, cursor: "pointer",
                  border: `2px solid ${C.red}66`, background: "#FFF6F4", textAlign: "left",
                }}
              >
                <span style={{ display: "block", fontWeight: 800, fontSize: 16 }}>
                  ✏️ 错题订正 · {weakCount} 个
                </span>
                <span style={{ display: "block", fontSize: 12, color: "#9C9382" }}>
                  专练做错过的字词，练会了就消失
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* progress paws */}
      <div style={{ display: "flex", justifyContent: "center", gap: 8, marginTop: 22 }}>
        {ACTIVITIES.map((_, i) => (
          <span key={i} style={{ fontSize: 30, filter: progress[i] ? "none" : "grayscale(1)", opacity: progress[i] ? 1 : 0.4 }}>🐾</span>
        ))}
      </div>
      <p style={{ textAlign: "center", color: C.bamboo, fontWeight: 700, marginTop: 8 }}>
        {message}
      </p>

      <div style={{ display: "flex", justifyContent: "center", gap: 14, marginTop: 18, flexWrap: "wrap" }}>
        <BigButton color={C.bamboo} light onClick={onOpenArchive}>📚 历史记录</BigButton>
        {onOpenAssessment && (
          <BigButton color={C.gold} light onClick={onOpenAssessment}>📋 测一测</BigButton>
        )}
        <button onClick={onLogout} style={{
          minHeight: 56, padding: "0 18px", background: "none", border: "none", color: "#9C9382",
          fontSize: 15, textDecoration: "underline", cursor: "pointer",
        }}>退出登录</button>
      </div>

      <HowTo />

      {showFinale && (
        /* 点哪儿都能关掉 —— 五六岁的孩子不会去找那个「继续看看」，
           挡在前面又点不动，就以为是坏了。 */
        <div
          onClick={() => setShowFinale(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 60, background: "rgba(253,246,236,0.97)",
            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
            textAlign: "center", padding: 24, cursor: "pointer",
          }}
        >
          <Confetti count={120} />
          <div style={{ animation: "pa-jump 0.7s ease-in-out infinite" }}>
            <Panda sz={170} avatar={avatar} />
          </div>
          <div style={{ fontSize: 44, letterSpacing: 8, marginTop: 6 }}>🎓</div>
          <h2 style={{ fontSize: 26, margin: "8px 0" }}>本周全部完成！</h2>
          <p style={{ fontSize: 18, color: "#6B6356" }}>PanPan为你鼓掌！👏</p>
          <div
            onClick={(ev) => ev.stopPropagation()}
            style={{ display: "flex", gap: 14, marginTop: 18, flexWrap: "wrap", justifyContent: "center", position: "relative", zIndex: 1 }}
          >
            <BigButton color={C.gold} onClick={() => { setShowFinale(false); onOpenArchive(); }}>查看历史记录 📚</BigButton>
            <BigButton color={C.bamboo} light onClick={() => setShowFinale(false)}>继续看看</BigButton>
          </div>
          <p style={{ fontSize: 13, color: "#9C9382", marginTop: 14 }}>点任意地方继续</p>
        </div>
      )}
    </div>
  );
}

/* ===================================================================
   使用说明 —— 默认收起来。

   家长反映不知道小测会重点考之前错的字、也没注意到报告里的「还没记牢」
   那一块。这些设计不写出来没人会发现，但天天摆在首页上又嫌吵，
   所以折起来放在最底下。
   =================================================================== */
const HOWTO = [
  ["每天怎么用", [
    "一节课有 6 个练习：认一认、听一听、找一找、描一描、拼词语、拼句子。",
    "每做完一个点亮一颗星，6 颗全亮就是这一课完成了。",
    "点「📚 历史记录」可以回去重做以前学过的课，星星照样记。",
  ]],
  ["小测（学完五课出现一张）", [
    "15 道题：听字音选字 5 道、读句子填空 5 道、读小短文回答问题 5 道。",
    "可以反复做，每次都是新抽的题。",
    "🎯 小测会重点考孩子之前做错过的字 —— 错过的出现得多，记牢的出现得少。",
  ]],
  ["做完小测看什么", [
    "按课给出「掌握了 / 再练一练 / 要回去巩固」，没过的那一课旁边有「去复习」可以直接跳过去。",
    "🎯 报告最下面有一块「这几个还没记牢」，列出这次错的字 —— 这几个字下次小测会多考。",
  ]],
  ["错题订正", [
    "错过字以后，小测那一区会多出一个「✏️ 错题订正」。",
    "它只考孩子错过的字和词，错得越多排越前面；真练会了就会自己消失。",
  ]],
  ["关于声音", [
    "字音和词语都是老师自己录的真人发音，不是机器音。",
    "听不清可以点那个喇叭再听一遍。答错的时候会把正确答案念给孩子听。",
  ]],
];

function HowTo() {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginTop: 26, borderTop: `1px dashed ${C.border}`, paddingTop: 14 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          width: "100%", minHeight: 48, background: "none", border: "none", cursor: "pointer",
          color: "#8A8276", fontSize: 15, fontWeight: 700, textAlign: "center",
        }}
      >
        📖 使用说明 {open ? "▾" : "▸"}
      </button>
      {open && (
        <div style={{
          textAlign: "left", background: "#FFFDF8", border: `2px solid ${C.border}`,
          borderRadius: 14, padding: "14px 16px", marginTop: 6,
        }}>
          {HOWTO.map(([title, lines]) => (
            <div key={title} style={{ marginBottom: 14 }}>
              <b style={{ fontSize: 15, color: C.ink }}>{title}</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 20, color: "#6B6356", fontSize: 14, lineHeight: 1.8 }}>
                {lines.map((t) => <li key={t}>{t}</li>)}
              </ul>
            </div>
          ))}
          <p style={{ fontSize: 13, color: "#9C9382", margin: 0 }}>
            有问题随时找老师。
          </p>
        </div>
      )}
    </div>
  );
}
