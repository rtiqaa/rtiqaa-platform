import React, { useState, useEffect, useRef } from 'react';
import { Bot, User as UserIcon, Copy, Check, Sparkles } from 'lucide-react';
import { AIMessage as AIMessageType } from '../../types';

interface AIMessageProps {
  message: AIMessageType;
  userName?: string;
}

export const AIMessage: React.FC<AIMessageProps> = ({ message, userName }) => {
  const isAssistant = message.role === 'assistant';
  const [copied, setCopied] = useState(false);

  const [copyError, setCopyError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const handleCopy = async () => {
    setCopyError(null);
    setCopying(true);
    try {
      await navigator.clipboard.writeText(message.content);
      if (!mounted.current) return;
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      if (mounted.current) {
        setCopied(false);
        setCopyError('تعذر نسخ الرد. يمكنك تحديد النص ونسخه يدويًا.');
      }
    } finally {
      if (mounted.current) setCopying(false);
    }
  };

  // Render a small, safe Markdown subset as React text, never as raw HTML.
  const formatInline = (text: string) => text.split(/(\*\*.*?\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index} className="font-bold text-slate-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index} dir="auto" className="rounded bg-slate-100 px-1 font-mono">{part.slice(1, -1)}</code>;
    }
    return part;
  });

  const renderContent = (content: string) => {
    const lines = content.split('\n');
    const blocks: React.ReactNode[] = [];
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (line.trimStart().startsWith('```')) {
        const key = index;
        const code: string[] = [];
        while (++index < lines.length && !lines[index].trimStart().startsWith('```')) code.push(lines[index]);
        blocks.push(<pre key={key} dir="ltr" className="my-3 max-w-full overflow-x-auto rounded-xl bg-slate-900 p-3 text-left text-xs text-slate-100"><code>{code.join('\n')}</code></pre>);
      } else if (/^(?:[-*] |\d+\.\s)/.test(line)) {
        const key = index;
        const ordered = /^\d+\.\s/.test(line);
        const pattern = ordered ? /^\d+\.\s/ : /^[-*] /;
        const items: React.ReactNode[] = [];
        do {
          items.push(<li key={index} className="my-1">{formatInline(lines[index].replace(pattern, ''))}</li>);
          index++;
        } while (index < lines.length && pattern.test(lines[index]));
        index--;
        const List = ordered ? 'ol' : 'ul';
        blocks.push(<List key={key} start={ordered ? Number(line.match(/^\d+/)?.[0]) : undefined}
          className={`my-2 ps-5 ${ordered ? 'list-decimal' : 'list-disc'}`}>{items}</List>);
      } else if (/^#{1,3} /.test(line)) {
        const Heading = line.startsWith('### ') ? 'h4' : line.startsWith('## ') ? 'h3' : 'h2';
        blocks.push(<Heading key={index} className="mt-3 mb-1 text-base font-bold text-slate-900">{formatInline(line.replace(/^#{1,3} /, ''))}</Heading>);
      } else if (line.trim()) {
        blocks.push(<p key={index} className="my-1 leading-relaxed">{formatInline(line)}</p>);
      } else {
        blocks.push(<div key={index} className="h-2" aria-hidden="true" />);
      }
    }
    return blocks;
  };

  return (
    <div
      className={`flex items-start gap-3.5 my-3.5 ${
        isAssistant ? 'flex-row' : 'flex-row-reverse'
      }`}
    >
      <div
        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
          isAssistant
            ? 'bg-gradient-to-tr from-emerald-600 to-teal-500 text-white shadow-emerald-500/20'
            : 'bg-gradient-to-tr from-indigo-600 to-blue-600 text-white shadow-indigo-500/20'
        }`}
      >
        {isAssistant ? <Bot className="w-5 h-5" /> : <UserIcon className="w-5 h-5" />}
      </div>

      <div
        className={`min-w-0 max-w-[85%] sm:max-w-[75%] rounded-2xl p-4.5 transition-all text-sm ${
          isAssistant
            ? 'bg-white border border-slate-200/80 shadow-sm text-slate-800 rounded-tr-sm'
            : 'bg-indigo-600 text-white rounded-tl-sm shadow-md shadow-indigo-600/10'
        }`}
      >
        <div className="flex items-center justify-between gap-3 mb-2 pb-1.5 border-b border-slate-100/50">
          <div className="flex items-center gap-1.5 font-semibold text-xs">
            {isAssistant ? (
              <>
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-800">مرشد رتقاء الذكي</span>
              </>
            ) : (
              <span className="text-white/90">{userName || 'أنت'}</span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            {isAssistant && (
              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={copying}
                aria-label="نسخ رد المساعد"
                className="text-slate-400 hover:text-slate-700 transition flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded border border-slate-200/60"
                title="نسخ الرد"
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-600 text-[10px]">تم النسخ</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span className="text-[10px]">نسخ</span>
                  </>
                )}
              </button>
            )}
            <span className={isAssistant ? 'text-slate-400 text-[10px]' : 'text-white/70 text-[10px]'}>
              {new Date(message.createdAt).toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>

        <div dir="auto" className={isAssistant ? 'text-slate-800 break-words' : 'text-white whitespace-pre-wrap break-words'}>
          {isAssistant ? renderContent(message.content) : message.content}
        </div>
        {copied && <p role="status" className="mt-2 text-xs text-emerald-700">تم نسخ الرد.</p>}
        {copyError && <p role="alert" className="mt-2 text-xs text-red-700">{copyError}</p>}
      </div>
    </div>
  );
};
