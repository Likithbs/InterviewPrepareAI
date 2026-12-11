"""Initial tables: users, interview_sessions, interview_messages, code_submissions

Revision ID: 001_initial
Revises: 
Create Date: 2026-06-08
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

# revision identifiers, used by Alembic.
revision: str = '001_initial'
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # -- subscription_tier enum --
    subscription_tier_enum = sa.Enum('free', 'pro', 'premium', name='subscription_tier')
    subscription_tier_enum.create(op.get_bind(), checkfirst=True)

    # -- session_status enum --
    session_status_enum = sa.Enum('active', 'completed', 'abandoned', name='session_status')
    session_status_enum.create(op.get_bind(), checkfirst=True)

    # -- message_role enum --
    message_role_enum = sa.Enum('user', 'assistant', name='message_role')
    message_role_enum.create(op.get_bind(), checkfirst=True)

    # -- users --
    op.create_table(
        'users',
        sa.Column('id', UUID(as_uuid=True), primary_key=True, server_default=sa.text('gen_random_uuid()')),
        sa.Column('clerk_id', sa.String(255), unique=True, nullable=False, index=True),
        sa.Column('email', sa.String(320), nullable=True),
        sa.Column('name', sa.String(255), nullable=True),
        sa.Column('avatar_url', sa.Text, nullable=True),
        sa.Column('subscription_tier', subscription_tier_enum, server_default='free', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )

    # -- interview_sessions --
    op.create_table(
        'interview_sessions',
        sa.Column('id', UUID(as_uuid=True), primary_key=True, server_default=sa.text('gen_random_uuid()')),
        sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False, index=True),
        sa.Column('session_key', sa.String(64), unique=True, nullable=False, index=True),
        sa.Column('interview_type', sa.String(20), nullable=False),
        sa.Column('problem_title', sa.String(500), nullable=True),
        sa.Column('language', sa.String(30), nullable=True),
        sa.Column('duration_minutes', sa.Integer, nullable=False, server_default='10'),
        sa.Column('mood', sa.String(30), nullable=True),
        sa.Column('target_role', sa.String(255), nullable=True),
        sa.Column('difficulty_level', sa.String(20), nullable=True),
        sa.Column('status', session_status_enum, server_default='active', nullable=False),
        sa.Column('summary_text', sa.Text, nullable=True),
        sa.Column('started_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('ended_at', sa.DateTime(timezone=True), nullable=True),
    )

    # -- interview_messages --
    op.create_table(
        'interview_messages',
        sa.Column('id', UUID(as_uuid=True), primary_key=True, server_default=sa.text('gen_random_uuid()')),
        sa.Column('session_id', UUID(as_uuid=True), sa.ForeignKey('interview_sessions.id', ondelete='CASCADE'), nullable=False, index=True),
        sa.Column('role', message_role_enum, nullable=False),
        sa.Column('content', sa.Text, nullable=False),
        sa.Column('code_snapshot', sa.Text, nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )

    # -- code_submissions --
    op.create_table(
        'code_submissions',
        sa.Column('id', UUID(as_uuid=True), primary_key=True, server_default=sa.text('gen_random_uuid()')),
        sa.Column('session_id', UUID(as_uuid=True), sa.ForeignKey('interview_sessions.id', ondelete='CASCADE'), nullable=True, index=True),
        sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False, index=True),
        sa.Column('language', sa.String(30), nullable=True),
        sa.Column('source_code', sa.Text, nullable=False),
        sa.Column('result_status', sa.String(50), nullable=True),
        sa.Column('stdout', sa.Text, nullable=True),
        sa.Column('stderr', sa.Text, nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table('code_submissions')
    op.drop_table('interview_messages')
    op.drop_table('interview_sessions')
    op.drop_table('users')

    sa.Enum(name='message_role').drop(op.get_bind(), checkfirst=True)
    sa.Enum(name='session_status').drop(op.get_bind(), checkfirst=True)
    sa.Enum(name='subscription_tier').drop(op.get_bind(), checkfirst=True)
