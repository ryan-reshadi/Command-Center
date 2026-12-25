export function profileState(auth={},booting=false,signingOut=false){
 if(booting)return {label:'Checking account',name:'Checking account',status:'Please wait',initials:'·',canLogin:false,canLogout:false,loading:true};
 const user=auth.user;
 if(user&&typeof user.workspaceKey==='string'&&/^[a-f0-9]{64}$/.test(user.workspaceKey)){
  const name=typeof user.name==='string'&&user.name.trim()?user.name.trim():'Student';
  const initials=name.split(/\s+/u).slice(0,2).map(part=>Array.from(part)[0]?.toUpperCase()||'').join('');
  return {label:name,name,status:signingOut?'Signing out…':'Signed in with Google',initials,canLogin:false,canLogout:true,loading:signingOut};
 }
 return {label:'Guest',name:'Guest workspace',status:auth.configured?'Not signed in':'Google sign-in needs setup',initials:'G',canLogin:!!auth.configured,canLogout:false,loading:false};
}
