'use strict';
// These lightweight hook schedulers mount no context Providers. Create real
// React contexts and read their declared defaults with React's own renderer.
// The old explicit learning-access seam intentionally has no Consumer.
exports.defaultContextHooks = root => {
 const React = require(root + '/node_modules/react');
 const {renderToStaticMarkup} = require(root + '/node_modules/react-dom/server');
 return {createContext:React.createContext,useContext(context){
  if (!context?.Consumer) return null;
  let value;
  renderToStaticMarkup(React.createElement(context.Consumer,null,current=>{value=current;return null;}));
  return value;
 }};
};
