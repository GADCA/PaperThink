/**
 * PaperThink's bundled writing standard. The examples are original paraphrases of
 * rhetorical moves checked against the indicated publication and PDF page.
 */
export const academicRules = [
  ['S01', '一句话承担一个明确任务。用研究对象、动作和可核验的性质组织句子。分别介绍两个不同对象，使用从句只在它确实表达依赖关系时。'],
  ['S02', '逐个检验形容词、副词与限定语。删去对含义没有贡献的修饰；原有量词、成立范围、时刻、强弱关系、误差性质和必要条件须保留。'],
  ['S03', '少用同义词轮换。先确认专业搭配是否符合该领域的用法；对不熟悉的术语宁可直接说明对象或操作。保持真正的复合术语，避免临时把多个词用连字符串起来。'],
  ['S04', '把必要条件放在相应的定义、假设、定理或策略里。首次引入符号只说明它是什么；启停时序、证明路线和局限放到各自相关的位置。'],
  ['S05', '用明确的因果或承接关系衔接段落。排查句中过渡词、行内解释性括号、冒号标签、连续并列 and、格式相同的三连句和段尾同义重复。保留必要的数学括号和缩写首定义。'],
  ['S06', '去掉人工拔高、空泛评述、写作元评论与防御性说明。说明前人方法具体解决什么、限制在哪里。只有作者给出材料时才使用首创、最优、严格比较等强断言。'],
  ['S07', '按章节功能控制信息量。摘要按问题、结果与验证推进；引言逐段建立问题；假设用平实陈述；定理陈述结论；证明按逻辑步骤推进；仿真说明观察与适用范围。'],
  ['S08', '核对句子的施事、对象和动词搭配。区分“研究考虑什么”和“方法解决什么”、指标约束方法与方法满足指标。后一句应增加信息，两个独立性质用合适的句子拆开。'],
  ['S09', '核验结果时区分观察与理论保证。不要由仿真声称普适结论，也不要在润色中补上作者没有给出的实验、文献或理论。'],
];

export const controlRules = [
  ['T01', '按照控制领域英文的直述习惯表达。系统先给出对象和关键信号已知性，已有结构性假设应放入对应假设；避免为了过渡给假设加小标题或另建一条冗余假设。'],
  ['T02', '控制器、估计器、信号和集合按其数学角色指定术语。区分参数估计值与估计器、参数收敛与跟踪收敛、稳定性与可稳定性、有限激励与持续激励、可行性与约束满足。'],
  ['T03', '采用 IEEE 控制论文常见引用格式并服从当前模板。公式用 eqref，图用 Fig.，表写 Table；缩写在正文第一次出现时定义。正文中自然融入范围说明与结构安排。'],
  ['T04', '只给核心公式或需要交叉引用的公式单独编号。把简短辅助定义放在邻近正文；在有多个子节的长节中用简短导语交代本节的具体工作。'],
  ['T05', '摘要写主要贡献与结果，减少非通用缩写、证明机制和内部术语。理论型贡献避免把普通仿真验证包装成创新。限制并列句的数量，以实际因果关系组织论证。'],
];

export const controlTerminology = [
  { concept: '系统对象', preferred: ['nonlinear system with parametric uncertainty', 'uncertain nonlinear system'], usage: '按实际对象选择，只有在信息有区分意义时才明确 continuous-time。' },
  { concept: '动力学和输出', preferred: ['system dynamics', 'output function', 'known nonlinear functions'], usage: '变量随模型明确。已有正式定义的 vector field、output map 可以保留。' },
  { concept: '参数', preferred: ['unknown constant parameter vector', 'parameter estimate', 'parameter estimator'], usage: '估计值、估计器和收敛性质分清。' },
  { concept: '控制器和探测信号', preferred: ['controller', 'nominal tracking controller', 'nominal control', 'active excitation'], avoid: ['nominal closed-loop control'], usage: '标称控制与闭环系统是不同对象。已有专名按作者定义保留。' },
  { concept: '性能目标和约束', preferred: ['prescribed performance envelope', 'prescribed performance specifications', 'prescribed performance bounds', 'control input constraints', 'transient performance'], avoid: ['prescribed transient performance', 'transient specifications'], usage: '用 satisfies 表达满足性能指标；漏斗控制文献的原有 funnel、明确的执行器 input saturation 不替换。' },
  { concept: '可行性', preferred: ['necessary feasibility conditions', 'feasibility conditions'], avoid: ['infeasibility conditions'], usage: '区分必要可行条件和不满足该条件时得到的不可行结论。' },
  { concept: '积分数据及信息矩阵', preferred: ['affine balance relation', 'integral regression', 'history Gram matrix', 'parameter consistency set'], usage: '在相同数学定义下保持统一。其它真实的信息矩阵保留原专业名称。' },
  { concept: '信息及激励', preferred: ['information acquisition time', 'persistent excitation', 'finite excitation'], avoid: ['effective full rank'], usage: '区分矩阵满秩、给定最小特征值阈值和参数收敛。作者定义了正的信息阈值时，定理用原有矩阵不等式或明确定义的阈值条件，要避免只写 full-rank information。PE 与 FE 保持原有量词和窗口定义。' },
  { concept: '主动激励方法', preferred: ['segmented active excitation strategy', 'online early stopping', 'algorithm-independent lower bound', 'inter-segment settling', 'settling duration', 'settling neighborhood', 'excitation-settling cycle', 'transient information capacity'], usage: '这些只用于相应、由作者定义的概念。不要把作者结果扩展到其它控制器或方法。' },
  { concept: '后续和高速跟踪', preferred: ['subsequent tracking performance', 'tracking accuracy', 'fast maneuvers'], avoid: ['demanding maneuvers'], usage: '区分公布的量化跟踪误差与一般任务难度。' },
];

export const chineseRules = [
  ['ZH01', '修改中文原稿时保持原文语言。沿用该论文已经定义的中文术语，英文缩写和专有名称按稿件既有规范处理。不要把中文正文逐句翻成英语。'],
  ['ZH02', '陈述事实时直接交代对象、条件和结论。删去“众所周知”“不难发现”之类的套话，避免欧化句式、堆叠“的”、滥用“进行”和“通过……实现了……”。'],
  ['ZH03', '中文正文使用中文标点，数学环境与引用命令保持原样。分清假设、定理结论、证明步骤和实验观察，禁止把仿真观察写成一般性保证。'],
  ['ZH04', '中英文摘要、关键词和图表题注各自保留原来的语言。按当前模板沿用章节层级、编号方式和参考文献体例。'],
];

export const chineseControlTerminology = [
  { concept: '系统、估计量与误差', preferred: ['控制器', '闭环系统', '参数估计值', '跟踪误差'], usage: '按该稿件的数学定义区分对象。对参数或状态的结论保留原有量词、范数、时间区间和收敛条件。' },
  { concept: '激励与信息', preferred: ['持续激励', '有限激励', '信息矩阵最小特征值'], usage: '按文中定义区分激励条件和秩条件。给定信息阈值时写明阈值，不能仅换成“满秩”。' },
];

// These are in-house examples of sentence functions, without journal attribution.
export const chinesePatterns = [
  ['abstract', '摘要直接交代问题、方法与验证。', '针对输入受限系统的跟踪问题，本文给出闭环误差有界的充分条件。'],
  ['introduction', '引言明确指出对象和限制。', '执行器幅值受限时，增大反馈增益会缩小允许的初始误差范围。'],
  ['assumption', '假设直接陈述可用信号和成立范围。', '假设系统状态可测，外部扰动在所考虑的时间区间内有界。'],
  ['theorem', '把条件与保证写在同一作用域。', '若采样周期满足上述不等式，则闭环状态在任意初值下收敛到原点。'],
  ['proof', '证明的衔接句说明当前要做的事。', '将前式代入误差方程，可得下列上界。'],
  ['simulation', '实验叙述报告对照和观测。', '两组仿真采用相同的初始条件，分别记录峰值误差和收敛时间。'],
  ['remark', '说明定义的实际作用。', '该阈值用于判定有效信息方向，取值沿用前述定义。'],
].map(([genre, principle, example], index) => ({ id: 'ZH' + (index + 1), genre, file: 'PaperThink 中文写作示例', principle, example }));

const berger = ['Input-Constrained Funnel Control of Nonlinear Systems', 'IEEE Transactions on Automatic Control', '10.1109/TAC.2024.3352362'];
const lu = ['Robust adaptive model predictive control with persistent excitation conditions', 'Automatica', '10.1016/j.automatica.2023.110959'];
const parsi = ['An Explicit Dual Control Approach for Constrained Reference Tracking of Uncertain Linear Systems', 'IEEE Transactions on Automatic Control', '10.1109/TAC.2022.3176800'];
const kamalapurkar = ['Concurrent Learning for Parameter Estimation Using Dynamic State-Derivative Estimators', 'IEEE Transactions on Automatic Control', '10.1109/TAC.2017.2671343'];
const lee = ['Optimal excitation trajectories for mechanical systems identification', 'Automatica', '10.1016/j.automatica.2021.109773'];
const soloperto = ['Augmenting MPC Schemes With Active Learning: Intuitive Tuning and Guaranteed Performance', 'IEEE Control Systems Letters', '10.1109/LCSYS.2020.2983384'];

export const publishedPatterns = [
  ['abstract', berger, 1, '直接交代研究对象与约束，再报告能在什么条件下给出什么结论。', 'We study tracking for nonlinear systems with bounded inputs.'],
  ['abstract', lu, 1, '把收敛结论和需要的条件放在同一句或相邻两句，避免无条件推广。', 'The estimate converges under the stated excitation condition.'],
  ['introduction', berger, 1, '用两个具体目标之间的冲突引出问题，紧接研究对象，少用宏观背景。', 'The input bound restricts how quickly the error can decrease.'],
  ['introduction', parsi, 1, '先说明控制和辨识两个目标，再给出具体权衡的决策对象。', 'The input must track the reference and provide information for estimation.'],
  ['assumption', parsi, 2, '假设直接陈述测量可用性，读者能看出已知对象是什么。', 'The state is available for feedback.'],
  ['assumption', parsi, 4, '把维数关系写成明确的结构假设，在陈述之后说明它用于哪一个步骤。', 'Assume that the number of inputs is at least the number of regulated outputs.'],
  ['assumption', soloperto, 2, '在假设中直接给出可行性及时间和集合范围，明确何种控制律使其保持。', 'For every state in the specified set, the optimization problem admits a feasible input.'],
  ['theorem', kamalapurkar, 4, '先给出适用条件和数据集合，再陈述估计误差的性质。量词和条件随结论放置。', 'Suppose the stored data satisfy the rank condition. Then the parameter error converges.'],
  ['theorem', lu, 6, '按可行性、约束、收敛等性质分别陈述结论，每一项都对应清楚的条件。', 'If the initial state is feasible, the optimization remains feasible at subsequent steps.'],
  ['proof', kamalapurkar, 5, '用一句话指出要处理的证明情形。每个过渡说明实际依赖，别重复陈述上一个结论。', 'It remains to bound the error after the data update. The estimate in the preceding step gives this bound.'],
  ['remark', lee, 5, '备注解释度量选择或定义影响。用交代技术区别的句子，不靠自我评价来收尾。', 'This scaling changes the reported condition number. The underlying rank is unchanged.'],
  ['simulation', lee, 9, '说明实验对象、对照设置和评价量；把观测到的变化与理论声称分开。', 'Both trajectories used the same input bound. The recorded data gave a smaller condition number for the second trajectory.'],
  ['simulation', soloperto, 1, '用简短说明交代数值例子的验证功能，观测结果与前文保证对应。', 'The example compares tracking performance at two levels of excitation.'],
].map(([genre, [file, journal, doi], page, principle, example], index) => ({
  id: 'E' + (index + 1), genre, file, journal, doi, page, principle, example,
}));
