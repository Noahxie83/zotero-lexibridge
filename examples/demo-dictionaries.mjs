/* SPDX-License-Identifier: GPL-3.0-or-later */
// Original miniature dictionaries for the showcase. No commercial entries.
// word: [part of speech, UK pronunciation, definition, gloss, example, example gloss]
export const entries = {
  attention: ['noun', 'əˈtenʃn', 'A mechanism that decides how strongly each input contributes to a result.', '注意力；决定各输入对结果贡献多少的机制。', 'Attention lets a model relate distant words.', '注意力机制让模型关联相距较远的词。'],
  context: ['noun', 'ˈkɒntekst', 'The surrounding words that help explain a meaning.', '上下文；语境。', 'The context decides which sense applies.', '上下文决定采用哪个义项。'],
  converge: ['verb', 'kənˈvɜːdʒ', 'To move steadily towards a stable value.', '收敛；逐渐趋于稳定值。', 'The estimates converge after several rounds.', '几轮之后，估计值趋于收敛。'],
  gradient: ['noun', 'ˈɡreɪdiənt', 'The direction and rate of the steepest increase of a function.', '梯度；函数上升最快的方向与速率。', 'The gradient shows how to adjust each value.', '梯度指出每个数值应如何调整。'],
  layer: ['noun', 'ˈleɪə', 'One stage of processing between the input and the output.', '层；输入与输出之间的一级处理。', 'Each layer refines the previous result.', '每一层都细化上一层的结果。'],
  loss: ['noun', 'lɒs', 'A number that measures how far a prediction is from its target.', '损失；衡量预测与目标差距的数值。', 'The loss falls as training continues.', '随着训练继续，损失下降。'],
  network: ['noun', 'ˈnetwɜːk', 'A group of connected nodes that exchange information.', '网络；相互连接并交换信息的节点。', 'The network carries signals between its nodes.', '网络在节点之间传递信号。'],
  'neural network': ['noun', '', 'A model built from connected units with learnable parameters.', '神经网络；由带有可学习参数的连接单元构成的模型。', 'The neural network learns from examples.', '神经网络从样例中学习。'],
  normalization: ['noun', 'ˌnɔːməlaɪˈzeɪʃn', 'Rescaling values so that they can be compared.', '归一化；调整数值尺度以便比较。', 'Normalization keeps the scores in one range.', '归一化让各项得分处于同一范围。'],
  parameter: ['noun', 'pəˈræmɪtə', 'A value inside a model that is learned from data.', '参数；模型中从数据学得的数值。', 'Each parameter is updated after a batch.', '每个批次之后都会更新参数。'],
  perturbation: ['noun', 'ˌpɜːtəˈbeɪʃn', 'A small change made to a system or its input.', '扰动；对系统或输入的微小改变。', 'A slight perturbation can change the answer.', '轻微的扰动就可能改变答案。'],
  prediction: ['noun', 'prɪˈdɪkʃn', 'The value a model produces for an unseen input.', '预测；模型对未见输入给出的结果。', 'The prediction is compared with the label.', '将预测结果与标签比较。'],
  'pre-softmax': ['adjective', '', 'Describing values before the softmax operation.', 'softmax 运算之前的（数值）。', 'Inspect the pre-softmax values first.', '先查看 softmax 运算之前的数值。'],
  representation: ['noun', 'ˌreprɪzenˈteɪʃn', 'A form in which information is encoded for further use.', '表示；信息编码后供后续使用的形式。', 'A good representation separates the classes.', '好的表示能把不同类别区分开。'],
  token: ['noun', 'ˈtəʊkən', 'A unit of text, such as a word or part of a word.', '词元；词或词的一部分等文本单位。', 'The sentence is split into tokens.', '句子被切分成词元。'],
  transformation: ['noun', 'ˌtrænsfəˈmeɪʃn', 'A change that maps an input into a new representation.', '变换；把输入映射为新的表示。', 'A transformation changes the form of an input.', '变换改变输入的形式。'],
  weight: ['noun', 'weɪt', 'A number that scales how much one input matters.', '权重；衡量某个输入重要程度的数值。', 'A larger weight gives the word more influence.', '权重越大，该词的影响越大。'],
};

const study = ([word, [pos, ipa, definition, gloss, example, translation]]) => [word, `<link rel="stylesheet" href="style.css"><h2>${word}</h2>`
  + (ipa ? `<a class="ipa" href="sound://tone.wav">/${ipa}/</a>` : '') + `<hr><span class="pos">${pos}</span>`
  + (word === 'network' ? '<img src="images/network.svg" alt="network diagram">' : '')
  + `<p class="def">${definition}</p><p class="zh">${gloss}</p><p class="example">${example}</p><p class="zh">${translation}</p>`];
const pocket = ([word, [pos, , definition, gloss]]) => [word, `<link rel="stylesheet" href="style.css"><h2>${word}</h2><p><i>${pos === 'noun' ? 'n.' : pos === 'verb' ? 'v.' : 'adj.'}</i> <b>${gloss}</b></p><p class="def">${definition}</p>`];

export const dictionaries = [{
  path: 'demo/Study.mdx', name: '研究英语示例', nameEn: 'Study sample', entry: study,
  style: 'body{font:17px/1.6 Georgia,"Times New Roman",serif;margin:0;padding:12px 14px;color:#253440}h2{display:inline;font-size:27px;font-weight:700;color:#246a96;margin:0 10px 0 0}.ipa{color:#536575;font-size:17px;text-decoration:none}hr{border:0;border-top:1px solid #cbdce8;margin:8px 0 10px}.pos{color:#b42d36;font-style:italic}p{margin:6px 0}.def{font-weight:700}.zh{font-size:15px;color:#415363;margin-top:2px}.example{font-style:italic;color:#246a96;margin-top:10px}img{width:124px;float:right;margin:0 0 8px 16px}@media(max-width:360px){img{width:88px}}',
}, {
  path: 'demo/Pocket.mdx', name: '简明双语示例', nameEn: 'Pocket sample', entry: pocket,
  style: 'body{font:16px/1.6 "Segoe UI","Noto Sans CJK SC","Microsoft YaHei",sans-serif;margin:0;padding:12px 14px;color:#253440}h2{font-size:19px;margin:0}p{margin:4px 0}i{color:#2d7a4e}b{font-weight:600}.def{color:#536575;font-size:14px}',
}];
// Drawn without a background, so it suits light and dark pages alike.
export const diagram = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="130" viewBox="0 0 200 130"><g stroke="#4187b4" stroke-width="2" fill="none"><path d="M35 35 100 65 165 30M35 100 100 65 165 100"/></g><g fill="#4187b4"><circle cx="35" cy="35" r="9"/><circle cx="35" cy="100" r="9"/><circle cx="100" cy="65" r="12"/><circle cx="165" cy="30" r="9"/><circle cx="165" cy="100" r="9"/></g></svg>';
export const wordForms = ['transfor-mation', '@@@LINK=transformation'];

// A half-second tone stands in for a recording, so no real voice is included.
export function tone() {
  const rate = 16000, samples = 4000, wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(1200 * Math.sin(i * 2 * Math.PI * 600 / rate) * Math.sin(i * Math.PI / samples)), 44 + i * 2);
  return wav;
}
