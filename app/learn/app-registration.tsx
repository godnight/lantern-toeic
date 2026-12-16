/** Public App filing details, independent of account and learning state. */
export function AppRegistration(){
  return <section className="v041-app-registration" aria-label="App备案信息">
    <p>App备案号：<span>浙ICP备2026102851号-1A</span></p>
    <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">工信部备案查询</a>
  </section>;
}
