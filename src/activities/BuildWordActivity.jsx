import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { C } from "../theme";
import { shuffled } from "../utils";
import { BigButton } from "../components/ui";
import { playChar, playSequence, stopAudio } from "../audio";

/* ===================================================================
   拼词语 (Build the week's vocab words) — alternate game, not currently
   wired into ACTIVITIES. Uses the "vocab" field. Tap tiles into slots
   to spell each word.
   =================================================================== */
export default function BuildWordActivity({ meta, onDone, onAnswer }) {
  const words = useMemo(() => (meta.vocab || []).filter((w) => w && w.length), [meta.vocab]);
  const [wi, setWi] = useState(0);
  const word = words[wi] || "";
  const targetChars = useMemo(() => word.split(""), [word]);

  /* 提示随课程推进递减：
       第 1-10 课（L1）      整个词都写出来 —— 刚认字，先照着拼
       第 11-30 课（L2-L3）  只留第一个字，其余靠听
       第 31 课起（L4+）     一个字都不给，纯听力
     撤掉字面提示的这一刀落在 L3/L4 之间，正是课程自己的大类边界：
     L1-L3 是「启蒙识字」，L4 起进「基础阅读」—— 开始阅读了才靠听。
     老师自建的课没有课号，按最容易的来。 */
  const lessonNo = meta.lessonNo || 1;
  const hint = lessonNo <= 10 ? "full" : lessonNo <= 30 ? "partial" : "none";

  /* 念一个词：老师录过整词就放整词，否则退回单字接起来念。
     单字拼接没有连读和变调（「你好」实际念 ní hǎo），有字看时无所谓，
     纯听力档孩子就是照着这个音去记的，所以那一档要求整词录音。 */
  const sayWord = useCallback((w) => {
    const url = (meta.wordAudioMap || {})[w];
    return url ? playSequence([w], { [w]: url }) : playSequence(w.split(""), meta.audioMap);
  }, [meta.wordAudioMap, meta.audioMap]);

  const [tiles, setTiles] = useState([]);
  const [slots, setSlots] = useState([]);
  const [shake, setShake] = useState(false);
  /* 这个词这一轮拼错过没有 —— 一个词只上报一次。
     reportedRef 另记「已经报过了」：下面那句上报写在 setTiles 的 updater
     里（要读当前的牌才判得出对错），updater 是可能被 React 多跑一遍的，
     上报可不能跟着跑两遍。 */
  const missedRef = useRef(new Set());
  const reportedRef = useRef(new Set());
  const [okFlash, setOkFlash] = useState(false);

  const buildTiles = useCallback(() => {
    const base = targetChars.map((ch, i) => ({ id: "w" + i, ch }));
    const extraPool = [...(meta.chars || []), ...(meta.distractors || [])].filter((c) => !targetChars.includes(c));
    const extras = shuffled(extraPool).slice(0, Math.min(2, extraPool.length)).map((ch, i) => ({ id: "x" + i, ch }));
    setTiles(shuffled([...base, ...extras]).map((t) => ({ ...t, placed: null })));
    setSlots(new Array(targetChars.length).fill(null));
    setShake(false);
  }, [targetChars, meta.chars, meta.distractors]);

  useEffect(() => { buildTiles(); }, [buildTiles]);

  const check = useCallback((arr) => {
    setTiles((cur) => {
      const ok = arr.every((tid, i) => {
        const tl = cur.find((t) => t.id === tid);
        return tl && tl.ch === targetChars[i];
      });
      if (ok) {
        const w = targetChars.join("");
        if (onAnswer && !reportedRef.current.has(w)) {
          reportedRef.current.add(w);
          onAnswer(w, !missedRef.current.has(w));
        }
        setOkFlash(true);
        /* 只念刚点的那个字，不再回头把整个词念一遍。
           孩子点的是「羊」，紧接着又冒出「小」会打断他 —— 想再听整个词
           有上面的 🔊，进这个词时也已经念过一遍了。
           念完再翻页；保底 700ms，免得放不出声时一闪而过。 */
        const lastCh = targetChars[targetChars.length - 1];
        const readAloud = playSequence([lastCh], meta.audioMap);
        Promise.all([readAloud, new Promise((r) => setTimeout(r, 700))]).then(() => {
          setOkFlash(false);
          if (wi + 1 >= words.length) onDone();
          else setWi((p) => p + 1);
        });
      } else {
        missedRef.current.add(targetChars.join(""));
        setShake(true);
        setTimeout(buildTiles, 700);
      }
      return cur;
    });
  }, [targetChars, wi, words.length, onDone, buildTiles, meta.audioMap, onAnswer]);

  /* 换到下一个词时先念一遍，孩子知道自己在拼什么。
     用老师录的单字连起来念，缺哪个字才用机器音补。

     只认 word。audioMap 是每次 toMeta 新建的对象，realtime 一刷新
     身份就变，把它放进依赖会让同一个词从头重念好几遍 —— 每次重念又
     掐掉上一遍，听着就是「面…面…面包」。录音地址放 ref 里随用随取。 */
  const sayRef = useRef(sayWord);
  sayRef.current = sayWord;
  useEffect(() => {
    if (word) sayRef.current(word);
    return stopAudio;
  }, [word]);

  const place = useCallback((tileId) => {
    const tl = tiles.find((t) => t.id === tileId);
    /* 点一个字就念这个字。填满最后一格时交给 check 去念（那边会等它
       念完再翻页），这里不重复念，否则同一个字会被念两次、还互相掐断。 */
    const completes = slots.filter((s) => s === null).length === 1;
    if (tl && !completes) playChar(tl.ch, meta.audioMap);
    setSlots((prev) => {
      const firstEmpty = prev.indexOf(null);
      if (firstEmpty === -1) return prev;
      const ns = prev.slice();
      ns[firstEmpty] = tileId;
      setTiles((pt) => pt.map((t) => (t.id === tileId ? { ...t, placed: firstEmpty } : t)));
      if (!ns.includes(null)) setTimeout(() => check(ns), 180);
      return ns;
    });
  }, [check, tiles, slots, meta.audioMap]);

  const returnTile = useCallback((slotIndex) => {
    setSlots((prev) => {
      const tid = prev[slotIndex];
      if (!tid) return prev;
      const back = tiles.find((t) => t.id === tid);
      if (back) playChar(back.ch, meta.audioMap);
      const ns = prev.slice();
      ns[slotIndex] = null;
      setTiles((pt) => pt.map((t) => (t.id === tid ? { ...t, placed: null } : t)));
      return ns;
    });
  }, [tiles, meta.audioMap]);

  if (words.length === 0) {
    return <p style={{ color: "#9C9382", textAlign: "center" }}>老师还没设置“词汇”，先去内容设置里填几个词语吧（例如 山水、火山）。</p>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 20 }}>
      <p style={{ fontSize: 16, color: "#6B6356", textAlign: "center", margin: 0 }}>
        {hint === "full" ? "看上面的词，把字按顺序拼出来"
          : hint === "partial" ? "听一听是什么词，第一个字给你了，接着拼"
          : "听一听是什么词，把它拼出来"}
      </p>
      <div style={{ fontSize: 20, fontWeight: 800, display: "flex", alignItems: "center", gap: 10 }}>
        <span>
          拼出：
          <span style={{ color: C.bamboo, fontSize: 30, letterSpacing: 2 }}>
            {hint === "full" ? word
              : hint === "partial" ? targetChars.map((c, i) => (i === 0 ? c : "〇")).join("")
              : targetChars.map(() => "〇").join("")}
          </span>
        </span>
        <button
          onClick={() => sayWord(word)}
          title="再听一遍"
          style={{
            minHeight: 44, minWidth: 44, borderRadius: 12, border: `2px solid ${C.bamboo}`,
            background: hint === "full" ? "#fff" : "#EAF6EC",
            fontSize: 22, cursor: "pointer", lineHeight: 1,
          }}
        >🔊</button>
      </div>

      {/* slots */}
      <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
        {slots.map((tid, i) => {
          const tl = tid ? tiles.find((t) => t.id === tid) : null;
          const border = okFlash ? C.bamboo : shake ? C.red : tl ? C.bamboo : "#CFC7B8";
          return (
            <button key={i} onClick={() => tl && returnTile(i)} style={{
              width: 72, height: 84, minWidth: 56, borderRadius: 14,
              border: `3px ${tl ? "solid" : "dashed"} ${border}`,
              background: okFlash ? "#EAF6EC" : tl ? "#F2FAF3" : "#FFFDF8",
              fontSize: 44, fontWeight: 800, color: C.ink, cursor: tl ? "pointer" : "default",
              animation: shake ? "pa-shake .4s" : "none",
            }}>
              {tl ? tl.ch : ""}
            </button>
          );
        })}
      </div>

      {/* tray */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", maxWidth: 420 }}>
        {tiles.filter((t) => t.placed === null).map((t) => (
          <button key={t.id} onClick={() => place(t.id)} style={{
            width: 72, height: 84, minWidth: 56, borderRadius: 14, border: "none",
            background: C.gold, fontSize: 44, fontWeight: 800, color: C.ink, cursor: "pointer",
            boxShadow: "0 4px 0 rgba(0,0,0,0.12)",
          }}>
            {t.ch}
          </button>
        ))}
      </div>

      <div style={{ fontWeight: 800, color: "#8A8276" }}>第 {wi + 1} / {words.length} 个词</div>
      <BigButton color={C.bamboo} light onClick={buildTiles}>重新打乱 🔀</BigButton>
    </div>
  );
}
