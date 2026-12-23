const protectedText = /(```[\s\S]*?(?:```|$)|`[^`\r\n]*`|(?:https?:\/\/|www\.)\S+|[^\s<>]+@[^\s<>]+|(?:^|\s)[@#][\p{L}\p{M}\p{N}_\u200c]+)/giu;

export function cleanupPersian(text: string) {
  return text.split(protectedText).map((part, index) => {
    if (index % 2 === 1) return part;
    return part.replaceAll('ي', 'ی').replaceAll('ك', 'ک')
      // Join only common, recognizable verb forms. Nouns such as «می ناب» stay separate.
      .replace(/(?<![\p{L}\p{M}\u200c])(ن?می)[ \t]+((?:روم|روی|رود|رویم|روید|روند|رفتم|رفتی|رفت|رفتیم|رفتید|رفتند|شود|شوند|شد|شدم|دانم|دانید|توانم|توانی|تواند|توانیم|توانید|توانند|خواهم|خواهد|خواهند|کنم|کنی|کند|کنیم|کنید|کنند|خوانم|خواند|نویسم|نویسد))(?![\p{L}\p{M}\u200c])/gu, '$1\u200c$2')
      .replace(/([\p{Script=Arabic}&&\p{L}])[ \t]+([،؛؟.!…])/gv, '$1$2')
      .replace(/([،؛؟])(?=[\p{Script=Arabic}&&\p{L}])/gv, '$1 ');
  }).join('');
}
