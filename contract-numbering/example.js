
const {
    createMemoryStore,
    createNumberingService
} = require('./index');

async function main() {
    const store = createMemoryStore();
    const service = createNumberingService(store, {
        timeZone: 'Asia/Shanghai',
        capacity: 10000,
        refillPerSecond: 10000,
        maxWaitMs: 500
    });

    // 1. 规则配置化上线，无需发版；编号模板支持 {YYYY} {YY} {SEQ}
    await service.publishRule({
        code: 'PURCHASE',
        template: 'CG-{YYYY}-{SEQ}',
        seqDigits: 4,
        yearMode: 'reset'
    });
    const first = await service.issueNumber({
        ruleCode: 'PURCHASE',
        requestId: 'request-uuid-001',
        batchId: '2026-Q1-batch'
    });
    console.log('first issue:', first.fullNumber);

    // 2. 合规改规则：下一版立即生效，已发出去的号原样保留
    await service.publishRule({
        code: 'PURCHASE',
        template: 'HT-{YY}-{SEQ}',
        seqDigits: 6,
        yearMode: 'reset'
    });
    const second = await service.issueNumber({ ruleCode: 'PURCHASE' });
    console.log('after rule change:', second.fullNumber);
    console.log('old number still on file:', (await service.lookup(first.fullNumber)).fullNumber);

    // 3. 老合同上印的号仍可反查解析（跨所有历史规则版本）
    const parsed = await service.parse(first.fullNumber);
    console.log('parsed legacy number:', parsed);
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
