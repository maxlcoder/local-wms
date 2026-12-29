import React, {useState} from 'react';
import {Button, Divider, Form, Input, Popconfirm, Select, Space, Table, Tag} from 'antd';

const labels = {
  'accounts.read':'查看用户账号',
  'accounts.status':'停用和恢复用户账号',
  'spaces.read':'查看平台空间概况',
  'audit.read':'查看平台业务审计'
};
const auditLabels = {
  'administrator.created':'创建管理员',
  'role.created':'创建角色',
  'role.updated':'修改角色',
  'role.deleted':'删除角色',
  'role.assigned':'分配角色',
  'role.revoked':'撤销角色'
};

export default function AccessManager({roles, administrators, audit, busy, write}) {
  const [roleId,setRoleId] = useState('');
  const [adminId,setAdminId] = useState('');
  const [assignRole,setAssignRole] = useState('');
  const [roleForm] = Form.useForm();
  const [adminForm] = Form.useForm();
  const currentAdmin = administrators.find(item=>item.id===adminId);
  const assigned = currentAdmin?.roleIds ?? [];
  const selectRole = id=>{
    const role = roles.find(item=>item.id===id);
    setRoleId(role?.id ?? '');
    roleForm.setFieldsValue({name:role?.name ?? '',permissions:role?.permissions ?? []});
  };

  return <>
    <h2>角色配置</h2>
    <Form name="platform-role" form={roleForm} layout="vertical" initialValues={{permissions:[]}} onFinish={async values=>{
      if (await write(roleId ? 'roles/'+roleId : 'roles',values,roleId ? 'PUT' : 'POST')) selectRole('');
    }}>
      <Form.Item label="编辑角色">
        <Select aria-label="编辑角色" value={roleId} onChange={selectRole}
          options={[{value:'',label:'新建角色'},...roles.map(role=>({value:role.id,label:role.name}))]}/>
      </Form.Item>
      <Form.Item name="name" label="角色名称" rules={[{required:true,whitespace:true}]}>
        <Input maxLength={60}/>
      </Form.Item>
      <Form.Item name="permissions" label="平台权限">
        <Select mode="multiple" aria-label="平台权限" placeholder="选择平台权限"
          options={Object.entries(labels).map(([value,label])=>({value,label}))}/>
      </Form.Item>
      <Space>
        <Button type="primary" htmlType="submit" loading={busy} disabled={busy}>{roleId ? '保存角色' : '创建角色'}</Button>
        {roleId && <Popconfirm title="删除该角色？" okText="删除" cancelText="取消"
          onConfirm={async()=>{if (await write('roles/'+roleId,undefined,'DELETE')) selectRole('');}}>
          <Button danger disabled={busy}>删除角色</Button>
        </Popconfirm>}
      </Space>
    </Form>
    <Divider/>
    <h2>平台管理员</h2>
    <Form name="platform-administrator" form={adminForm} layout="vertical" onFinish={async values=>{
      if (await write('administrators',values,'POST')) adminForm.resetFields();
    }}>
      <Form.Item name="name" label="新管理员账号" rules={[{required:true,whitespace:true}]}>
        <Input autoComplete="off" maxLength={120}/>
      </Form.Item>
      <Form.Item name="password" label="初始密码" rules={[{required:true,min:12,max:72}]}>
        <Input.Password autoComplete="new-password" maxLength={72}/>
      </Form.Item>
      <Button htmlType="submit" loading={busy} disabled={busy}>创建管理员</Button>
    </Form>
    <Space wrap style={{marginTop:16}}>
      <Select aria-label="选择管理员" placeholder="选择管理员" style={{minWidth:220}}
        value={adminId || undefined} onChange={value=>{setAdminId(value);setAssignRole('');}}
        options={administrators.map(item=>({value:item.id,label:item.name}))}/>
      {currentAdmin?.superAdmin && <Tag color="blue">超级管理员</Tag>}
      {currentAdmin && !currentAdmin.superAdmin && <>
        <Select aria-label="待分配角色" placeholder="待分配角色" style={{minWidth:160}} value={assignRole || undefined}
          onChange={setAssignRole} options={roles.filter(role=>!assigned.includes(role.id)).map(role=>({value:role.id,label:role.name}))}/>
        <Button disabled={busy || !assignRole} onClick={async()=>{
          if (await write('administrators/'+adminId+'/roles/'+assignRole,undefined,'PUT')) setAssignRole('');
        }}>分配角色</Button>
      </>}
    </Space>
    {currentAdmin && !currentAdmin.superAdmin && <Table rowKey="id" pagination={false}
      dataSource={roles.filter(role=>assigned.includes(role.id))} columns={[
        {title:'已分配角色',dataIndex:'name'},
        {title:'权限',dataIndex:'permissions',render:permissions=>permissions.map(permission=><Tag key={permission}>{labels[permission]}</Tag>)},
        {title:'操作',render:(_,role)=><Button danger disabled={busy} onClick={()=>write('administrators/'+adminId+'/roles/'+role.id,undefined,'DELETE')}>撤销角色</Button>}
      ]}/>}
    <Divider/>
    <h2>权限变更记录</h2>
    <Table rowKey="id" dataSource={audit} columns={[
      {title:'操作者',dataIndex:'adminName'},
      {title:'动作',dataIndex:'action',render:action=>auditLabels[action]},
      {title:'对象',render:(_,event)=>[event.detail.name,event.detail.roleName].filter(Boolean).join(' · ') || event.targetId},
      {title:'时间',dataIndex:'time',render:time=>new Date(time).toLocaleString('zh-CN')}
    ]}/>
  </>;
}
